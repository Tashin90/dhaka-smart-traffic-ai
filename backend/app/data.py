"""Static geography for Dhaka Smart Traffic AI.

32 intersections/areas across five zones. Coordinates are approximate real
locations; x/y are 0-100 map coordinates (x east, y south) derived roughly
from geography for a schematic frontend map. ``base_load`` (0-1) is the
synthetic chronic demand pressure used by the telemetry simulator and the
ML model; ``capacity_vehicles`` scales vehicle counts/queues.
"""

from __future__ import annotations

# id, name, zone, lat, lng, x, y, base_load, capacity_vehicles
_ROWS: list[tuple[str, str, str, float, float, float, float, float, int]] = [
    # Central
    ("shahbagh", "Shahbagh", "Central", 23.7380, 90.3950, 48, 58, 0.86, 2400),
    ("farmgate", "Farmgate", "Central", 23.7570, 90.3900, 46, 52, 0.88, 2600),
    ("karwan-bazar", "Karwan Bazar", "Central", 23.7500, 90.3930, 47, 54, 0.84, 2200),
    ("tejgaon", "Tejgaon", "Central", 23.7630, 90.4020, 50, 50, 0.76, 2000),
    ("motijheel", "Motijheel", "Central", 23.7330, 90.4170, 58, 60, 0.90, 2800),
    ("gulistan", "Gulistan", "Central", 23.7250, 90.4070, 54, 62, 0.89, 2700),
    ("paltan", "Paltan", "Central", 23.7350, 90.4100, 54, 59, 0.82, 2100),
    # North
    ("uttara", "Uttara", "North", 23.8750, 90.3790, 42, 8, 0.72, 2300),
    ("airport", "Airport", "North", 23.8430, 90.3970, 48, 16, 0.78, 2400),
    ("banani", "Banani", "North", 23.7940, 90.4040, 52, 32, 0.80, 2200),
    ("gulshan", "Gulshan", "North", 23.7920, 90.4170, 58, 33, 0.74, 2000),
    ("mohakhali", "Mohakhali", "North", 23.7780, 90.4010, 51, 38, 0.85, 2500),
    ("bashundhara", "Bashundhara R/A", "North", 23.8190, 90.4480, 72, 24, 0.68, 1900),
    ("badda", "Badda", "North", 23.7800, 90.4260, 62, 38, 0.79, 2100),
    # West
    ("dhanmondi", "Dhanmondi", "West", 23.7460, 90.3740, 38, 55, 0.77, 2100),
    ("mohammadpur", "Mohammadpur", "West", 23.7650, 90.3590, 30, 50, 0.75, 2000),
    ("mirpur1", "Mirpur-1", "West", 23.7960, 90.3540, 28, 36, 0.81, 2300),
    ("mirpur10", "Mirpur-10", "West", 23.8070, 90.3680, 34, 32, 0.83, 2400),
    ("pallabi", "Pallabi", "West", 23.8280, 90.3650, 33, 24, 0.70, 1800),
    ("shyamoli", "Shyamoli", "West", 23.7740, 90.3660, 33, 47, 0.78, 2000),
    ("gabtoli", "Gabtoli", "West", 23.7830, 90.3440, 22, 42, 0.80, 2200),
    # East
    ("rampura", "Rampura", "East", 23.7610, 90.4210, 60, 45, 0.79, 2100),
    ("khilgaon", "Khilgaon", "East", 23.7500, 90.4250, 61, 50, 0.76, 1900),
    ("malibagh", "Malibagh", "East", 23.7480, 90.4120, 55, 51, 0.82, 2200),
    ("jatrabari", "Jatrabari", "East", 23.7100, 90.4350, 66, 68, 0.87, 2600),
    ("demra", "Demra", "East", 23.7210, 90.4850, 84, 64, 0.66, 1700),
    # South
    ("lalbagh", "Lalbagh", "South", 23.7190, 90.3880, 45, 65, 0.78, 1900),
    ("kamrangirchar", "Kamrangirchar", "South", 23.7160, 90.3730, 38, 66, 0.72, 1600),
    ("keraniganj", "Keraniganj Gateway", "South", 23.7000, 90.3650, 34, 72, 0.69, 1700),
    ("sadarghat", "Sadarghat", "South", 23.7100, 90.4070, 54, 68, 0.84, 2300),
    ("wari", "Wari", "South", 23.7180, 90.4150, 57, 65, 0.75, 1800),
    ("gendaria", "Gendaria", "South", 23.7050, 90.4150, 57, 70, 0.73, 1700),
]

ZONES: list[str] = ["Central", "North", "West", "East", "South"]

INTERSECTIONS: dict[str, dict] = {
    row[0]: {
        "id": row[0],
        "name": row[1],
        "zone": row[2],
        "area": row[2],
        "lat": row[3],
        "lng": row[4],
        "x": row[5],
        "y": row[6],
        "base_load": row[7],
        "capacity_vehicles": row[8],
    }
    for row in _ROWS
}

# Undirected road graph: (from_id, to_id, distance_km). Edges follow
# geographically/logically adjacent areas and major corridors.
EDGES: list[tuple[str, str, float]] = [
    # North corridor (Airport Road / Mirpur DOHS side)
    ("uttara", "airport", 4.5),
    ("airport", "banani", 6.0),
    ("airport", "bashundhara", 7.0),
    ("airport", "pallabi", 6.5),
    ("bashundhara", "badda", 4.5),
    ("bashundhara", "gulshan", 5.0),
    ("banani", "gulshan", 2.0),
    ("banani", "mohakhali", 2.0),
    ("gulshan", "badda", 3.0),
    ("badda", "rampura", 3.5),
    ("mohakhali", "tejgaon", 2.5),
    ("mohakhali", "rampura", 4.5),
    # West / Mirpur
    ("pallabi", "mirpur10", 2.5),
    ("pallabi", "mirpur1", 4.0),
    ("mirpur10", "mirpur1", 3.0),
    ("mirpur10", "banani", 6.5),
    ("mirpur10", "shyamoli", 4.5),
    ("mirpur1", "gabtoli", 3.0),
    ("mirpur1", "shyamoli", 3.5),
    ("gabtoli", "shyamoli", 3.0),
    ("gabtoli", "mohammadpur", 4.5),
    ("shyamoli", "mohammadpur", 2.0),
    ("shyamoli", "dhanmondi", 3.5),
    ("shyamoli", "farmgate", 4.5),
    ("mohammadpur", "dhanmondi", 3.0),
    ("mohammadpur", "karwan-bazar", 5.0),
    ("dhanmondi", "karwan-bazar", 3.5),
    ("dhanmondi", "shahbagh", 4.0),
    ("dhanmondi", "lalbagh", 3.5),
    ("dhanmondi", "kamrangirchar", 4.5),
    # Central
    ("tejgaon", "farmgate", 2.0),
    ("tejgaon", "karwan-bazar", 2.0),
    ("tejgaon", "malibagh", 4.0),
    ("farmgate", "karwan-bazar", 1.2),
    ("farmgate", "shahbagh", 3.0),
    ("karwan-bazar", "shahbagh", 2.5),
    ("shahbagh", "paltan", 2.0),
    ("shahbagh", "lalbagh", 3.0),
    ("shahbagh", "motijheel", 3.0),
    ("paltan", "gulistan", 1.2),
    ("paltan", "motijheel", 1.5),
    ("gulistan", "motijheel", 1.5),
    ("gulistan", "sadarghat", 2.0),
    ("gulistan", "lalbagh", 3.5),
    # East
    ("malibagh", "rampura", 2.5),
    ("malibagh", "khilgaon", 2.0),
    ("malibagh", "paltan", 3.5),
    ("rampura", "khilgaon", 2.5),
    ("khilgaon", "jatrabari", 5.0),
    ("khilgaon", "wari", 4.5),
    ("motijheel", "khilgaon", 4.0),
    ("motijheel", "wari", 2.0),
    ("jatrabari", "demra", 6.0),
    ("jatrabari", "gendaria", 3.5),
    ("jatrabari", "wari", 3.0),
    # South / old Dhaka
    ("wari", "gendaria", 1.5),
    ("wari", "sadarghat", 1.8),
    ("gendaria", "sadarghat", 2.0),
    ("sadarghat", "lalbagh", 2.5),
    ("lalbagh", "kamrangirchar", 2.0),
    ("kamrangirchar", "keraniganj", 3.0),
    ("keraniganj", "sadarghat", 5.0),
    ("keraniganj", "gendaria", 6.0),
]

# Copilot / free-text aliases -> intersection id. Longest match wins.
ALIASES: dict[str, str] = {
    "mirpur 10": "mirpur10",
    "mirpur-10": "mirpur10",
    "mirpur10": "mirpur10",
    "mirpur 1": "mirpur1",
    "mirpur-1": "mirpur1",
    "mirpur1": "mirpur1",
    "mirpur": "mirpur10",
    "karwan bazar": "karwan-bazar",
    "karwan-bazar": "karwan-bazar",
    "karwanbazar": "karwan-bazar",
    "bashundhara": "bashundhara",
    "bimanbondor": "airport",
    "airport": "airport",
    "keraniganj": "keraniganj",
    "kamrangirchar": "kamrangirchar",
    "mohammadpur": "mohammadpur",
    "mohakhali": "mohakhali",
    "dhanmondi": "dhanmondi",
    "jatrabari": "jatrabari",
    "sadarghat": "sadarghat",
    "khilgaon": "khilgaon",
    "malibagh": "malibagh",
    "rampura": "rampura",
    "motijheel": "motijheel",
    "gulistan": "gulistan",
    "shahbagh": "shahbagh",
    "farmgate": "farmgate",
    "tejgaon": "tejgaon",
    "paltan": "paltan",
    "uttara": "uttara",
    "banani": "banani",
    "gulshan": "gulshan",
    "badda": "badda",
    "pallabi": "pallabi",
    "shyamoli": "shyamoli",
    "gabtoli": "gabtoli",
    "demra": "demra",
    "lalbagh": "lalbagh",
    "wari": "wari",
    "gendaria": "gendaria",
}
