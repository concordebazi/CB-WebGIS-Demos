"""
Regression tests for the GeoRisk AI API.

Expected values were produced by the original (pre-1.1) implementation,
so these tests guard against changes in results when the code is optimised.

Run from this folder:
    pip install -r requirements.txt pytest httpx
    pytest
"""

import pytest
from fastapi.testclient import TestClient

import api

# lat, lon, water level, elevation, slope, depression depth, within scenario
CASES = [
    (58.4165, 15.618, 1.0, 46.71, 2.7, None, False),
    (58.4165, 15.618, 3.0, 46.71, 2.7, None, False),
    (58.41, 15.62, 1.0, 54.14, 1.19, 0.0, False),
    (58.41, 15.62, 3.0, 54.14, 1.19, 0.0, False),
    (58.41, 15.628, 1.0, 45.02, 2.86, None, False),
    (58.41, 15.628, 3.0, 45.02, 2.86, None, False),
    (58.4135, 15.635, 1.0, 39.92, 3.57, None, False),
    (58.4135, 15.635, 3.0, 39.92, 3.57, None, False),
    (58.408, 15.619, 1.0, 53.27, 3.41, 0.0, False),
    (58.408, 15.619, 3.0, 53.27, 3.41, 0.0, False),
    (58.411, 15.63, 1.0, 41.77, 2.06, None, False),
    (58.411, 15.63, 3.0, 41.77, 2.06, None, False),
    (58.406, 15.636, 1.0, 37.2, 2.96, None, True),
    (58.406, 15.636, 3.0, 37.2, 2.96, None, True),
    (58.4125, 15.6215, 1.0, 46.79, 0.97, 0.37, False),
    (58.4125, 15.6215, 3.0, 46.79, 0.97, 0.37, False),
]


@pytest.fixture(scope="module")
def client():
    with TestClient(api.app) as c:
        yield c


@pytest.mark.parametrize("lat, lon, level, elevation, slope, depth, within", CASES)
def test_point_analysis(client, lat, lon, level, elevation, slope, depth, within):
    r = client.get("/elevation", params=dict(lat=lat, lon=lon, water_level=level))
    assert r.status_code == 200
    data = r.json()
    assert data["elevation_m"] == elevation
    assert data["slope_degrees"] == slope
    assert data["depression_depth_m"] == depth
    assert data["stangan_scenario"]["within_scenario"] is within
    assert data["stangan_scenario"]["water_level_increase_m"] == level


def test_higher_water_never_shrinks_scenario():
    areas = api.scenario_areas()
    levels = sorted(areas)
    for low, high in zip(levels, levels[1:]):
        assert not (areas[low] & ~areas[high]).any()


def test_outside_study_area(client):
    r = client.get("/elevation", params=dict(lat=58.5, lon=15.62))
    assert r.status_code == 400


def test_unsupported_water_level(client):
    r = client.get("/elevation", params=dict(lat=58.41, lon=15.62, water_level=0.7))
    assert r.status_code == 400


def test_health(client):
    assert client.get("/").json()["status"] == "running"
