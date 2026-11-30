"""
GeoRisk AI API — point analysis on Lantmäteriet elevation data.

All rasters are read into memory once at startup, and the Stångån scenario
areas for every supported water level are calculated once. A request is then
only a coordinate transform and a few array lookups.
"""

from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path

import numpy as np
import rasterio
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from rasterio.warp import transform as transform_coords
from scipy.ndimage import binary_propagation

BASE_DIR = Path(__file__).parent
DATA_FILE = BASE_DIR / "linkoping_study_area.tif"
DEPRESSION_FILE = BASE_DIR / "terrain_depressions.tif"
RIVER_MASK_FILE = BASE_DIR / "stangan_river_mask.tif"

REFERENCE_ELEVATION = 36.60  # Provisional DEM-based reference, RH 2000
SCENARIO_LEVELS = (0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0)

# 4-connectivity: water spreads only to directly adjacent cells
CONNECTIVITY = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], dtype=bool)


class Raster:
    """A single-band raster held in memory, with WGS84 -> pixel lookup."""

    def __init__(self, path):
        with rasterio.open(path) as src:
            self.data = src.read(1, masked=True)
            self.transform = src.transform
            self.inverse = ~src.transform
            self.crs = src.crs
            self.shape = src.shape
            self.res = src.res
            self.bounds = src.bounds
        self.valid = ~np.ma.getmaskarray(self.data)

    def project(self, lat, lon):
        xs, ys = transform_coords("EPSG:4326", self.crs, [lon], [lat])
        return xs[0], ys[0]

    def index(self, x, y):
        col, row = self.inverse * (x, y)
        return int(np.floor(row)), int(np.floor(col))

    def inside(self, row, col):
        return 0 <= row < self.shape[0] and 0 <= col < self.shape[1]


@lru_cache(maxsize=1)
def dem():
    if not DATA_FILE.exists():
        raise HTTPException(status_code=500, detail="Elevation dataset not found")
    return Raster(DATA_FILE)


@lru_cache(maxsize=1)
def depressions():
    return Raster(DEPRESSION_FILE) if DEPRESSION_FILE.exists() else None


@lru_cache(maxsize=1)
def scenario_areas():
    """Boolean area per water level: terrain at or below the scenario
    elevation that is connected to the Stångån river cells."""
    if not RIVER_MASK_FILE.exists():
        return None

    terrain = dem()
    with rasterio.open(RIVER_MASK_FILE) as river:
        if (river.crs != terrain.crs or river.transform != terrain.transform
                or river.shape != terrain.shape):
            raise HTTPException(status_code=500,
                                detail="Stångån river mask does not match the DEM")
        river_pixels = river.read(1) == 1

    values = terrain.data.filled(np.inf)
    areas = {}
    for level in SCENARIO_LEVELS:
        eligible = terrain.valid & (values <= REFERENCE_ELEVATION + level)
        areas[level] = binary_propagation(
            river_pixels & eligible, structure=CONNECTIVITY, mask=eligible
        )
    return areas


@asynccontextmanager
async def lifespan(app):
    """Load everything before the first request is served."""
    dem()
    depressions()
    scenario_areas()
    yield


app = FastAPI(
    title="GeoRisk AI API",
    description="Real terrain analysis using Lantmäteriet elevation data",
    version="1.1",
    lifespan=lifespan
)

# Allow local development and the public GeoRisk AI demo
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5500",
        "http://localhost:5500",
        "https://concordebazi.github.io"
    ],
    allow_methods=["GET"],
    allow_headers=["*"]
)



def slope_at(terrain, row, col):
    """Slope in degrees from the 3x3 neighbourhood (central differences)."""
    if not (1 <= row < terrain.shape[0] - 1 and 1 <= col < terrain.shape[1] - 1):
        return None

    window = terrain.data[row - 1:row + 2, col - 1:col + 2]
    if np.ma.getmaskarray(window).any():
        return None

    z = window.astype(float).filled(np.nan)
    dz_dx = (z[1, 2] - z[1, 0]) / (2 * abs(terrain.res[0]))
    dz_dy = (z[2, 1] - z[0, 1]) / (2 * abs(terrain.res[1]))
    return round(float(np.degrees(np.arctan(np.hypot(dz_dx, dz_dy)))), 2)


def depression_at(lat, lon):
    raster = depressions()
    if raster is None:
        return None

    row, col = raster.index(*raster.project(lat, lon))
    if not raster.inside(row, col) or not raster.valid[row, col]:
        return None

    depth = float(raster.data[row, col])
    return round(max(depth, 0.0), 2) if np.isfinite(depth) else None


def scenario_at(row, col, water_level):
    areas = scenario_areas()
    if areas is None:
        return None

    return {
        "water_level_increase_m": water_level,
        "scenario_elevation_m": round(REFERENCE_ELEVATION + water_level, 2),
        "within_scenario": bool(areas[water_level][row, col]),
        "method": "DEM-based terrain connectivity",
        "validated_flood_prediction": False
    }


@app.get("/")
def home():
    return {
        "application": "GeoRisk AI",
        "status": "running",
        "data_source": "Lantmäteriet"
    }


@app.get("/elevation")
def get_elevation(lat: float, lon: float, water_level: float = 1.0):

    if water_level not in SCENARIO_LEVELS:
        raise HTTPException(status_code=400, detail="Unsupported Stångån scenario level")

    terrain = dem()
    x, y = terrain.project(lat, lon)
    b = terrain.bounds

    if not (b.left <= x < b.right and b.bottom < y <= b.top):
        raise HTTPException(status_code=400, detail="Location outside study area")

    row, col = terrain.index(x, y)

    if not terrain.inside(row, col) or not terrain.valid[row, col]:
        raise HTTPException(status_code=404, detail="No elevation data at this location")

    return {
        "latitude": lat,
        "longitude": lon,
        "elevation_m": round(float(terrain.data[row, col]), 2),
        "slope_degrees": slope_at(terrain, row, col),
        "depression_depth_m": depression_at(lat, lon),
        "stangan_scenario": scenario_at(row, col, water_level),
        "vertical_reference": "RH 2000",
        "source": "Lantmäteriet"
    }
