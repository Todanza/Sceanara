"""Generates src/lib/pack-v2.ts, the file list of the 3D asset pack v2.

Every file gets a fixed URL (Poly Haven file API, or a GitHub commit) and its
exact size, which the Rust downloader checks. Run once when the pack changes:

    python3 -I dev/gen-pack-v2.py
"""
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "lib" / "pack-v2.ts"
UA = {"User-Agent": "scenara-pack-gen"}

KAYKIT_SHA = "672074b73ba276876a19e8816ecdc5241817ab47"
KAYKIT = f"https://raw.githubusercontent.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/{KAYKIT_SHA}"
QUAT_SHA = "722c39e964360beff2728a8ee4d103e2d11d457c"
QUAT = f"https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/{QUAT_SHA}"


def get_json(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return json.load(r)


def head_size(url):
    req = urllib.request.Request(url, method="HEAD", headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return int(r.headers["Content-Length"])


# (name, Poly Haven id, description)
HDRIS = [
    ("sky-day", "kloofendal_48d_partly_cloudy_puresky", "Daytime sky, partly cloudy, soft sun"),
    ("sky-sunset", "evening_road_01_puresky", "Golden-hour sunset sky, warm low sun"),
    ("sky-dusk", "qwantani_dusk_2_puresky", "Blue-hour dusk sky just after sunset"),
    ("sky-night", "dikhololo_night", "Starry night sky with faint horizon glow"),
    ("sky-night-moon", "qwantani_night_puresky", "Clear moonlit night sky, deep blue"),
    ("sky-overcast", "kloofendal_overcast_puresky", "Overcast grey sky, soft shadowless light"),
    ("misty-forest", "misty_pines", "Misty pine forest (fog, diffuse light) - also lights the scene"),
]
TEXTURES = [
    ("forest-floor", "forest_floor", "Forest ground: leaves, twigs and soil"),
    ("grass-rock", "aerial_grass_rock", "Grass with patches of rock and earth"),
    ("grass", "leafy_grass", "Lush green grass ground"),
    ("mud-leaves", "brown_mud_leaves_01", "Brown mud with fallen leaves (path, autumn)"),
    ("rocky-ground", "rocky_terrain_02", "Rocky mountain ground"),
    ("snow", "snow_02", "Snow-covered ground"),
    ("sand", "coast_sand_01", "Beach sand"),
    ("cobblestone", "cobblestone_floor_08", "Old cobblestone street / village floor"),
    ("wood-planks", "wood_planks", "Light wooden planks (floor, bridge, wall)"),
    ("dark-wood", "dark_wooden_planks", "Dark weathered wood (posts, beams, doors)"),
    ("plaster", "plastered_wall_02", "Pale plastered wall"),
    ("stone-wall", "stone_brick_wall_001", "Rough stone wall / foundation"),
    ("roof-tiles", "grey_roof_tiles", "Grey clay roof tiles (East-Asian style roofs)"),
    ("clay-roof", "clay_roof_tiles_02", "Red clay roof tiles"),
]
PH_MODELS = [
    ("lantern-wood", "wooden_lantern_01", "Old wooden lantern with glass", "0.22 x 0.23 x 0.53 m"),
    ("potted-plant", "potted_plant_02", "Leafy plant in a pot", "about 0.5 m tall"),
    ("clay-pot", "planter_pot_clay", "Clay planter pot", "about 0.4 m"),
    ("bucket", "wooden_bucket_01", "Wooden bucket", "about 0.35 m"),
    ("basket", "wicker_basket_02", "Wicker basket", "about 0.4 m"),
    ("stool", "wooden_stool_01", "Small wooden stool", "about 0.45 m tall"),
    ("ceramic-pot", "ceramic_pot", "Glazed ceramic jar", "about 0.4 m"),
    ("barrel", "Barrel_01", "Wooden barrel", "about 0.9 m tall"),
    ("crate", "wooden_crate_01", "Wooden crate", "about 0.5 m"),
    ("bench", "painted_wooden_bench", "Painted wooden bench", "about 1.5 m long"),
    ("boulder", "boulder_01", "Large mossy boulder", "about 1.5 m"),
    ("mossy-rocks", "rock_moss_set_01", "Wide spread of mossy rocks (a rocky outcrop)", ""),
    ("stump", "tree_stump_01", "Tree stump", "about 0.6 m"),
    ("fern", "fern_02", "Fern plant", "about 0.6 m"),
    ("dead-trunk", "dead_tree_trunk", "Fallen dead tree trunk", "about 3 m long"),
]
# (name, file, description, hint) - Quaternius Ultimate Nature / Animated Animals (CC0), low-poly
QUAT_MODELS = [
    # (name, file, description, real height in metres the app scales to; None = sized by the scene)
    ("tree", "nature_pack/CommonTree_1", "Low-poly round leafy tree", 6),
    ("tree-2", "nature_pack/CommonTree_3", "Low-poly leafy tree, slimmer", 6),
    ("tree-autumn", "nature_pack/CommonTree_Autumn_1", "Low-poly tree with orange autumn leaves", 6),
    ("tree-pine", "nature_pack/PineTree_1", "Low-poly pine tree", 7),
    ("tree-birch", "nature_pack/BirchTree_1", "Low-poly birch tree", 7),
    ("tree-willow", "nature_pack/Willow_1", "Low-poly willow tree", 6),
    ("tree-dead", "nature_pack/CommonTree_Dead_1", "Bare dead tree", 5),
    ("tree-snow", "nature_pack/PineTree_Snow_1", "Snowy pine tree", 7),
    ("bush", "nature_pack/Bush_1", "Low-poly bush", 1.0),
    ("bush-berries", "nature_pack/BushBerries_1", "Bush with berries", 1.0),
    ("rock-moss", "nature_pack/Rock_Moss_1", "Mossy low-poly rock", 0.6),
    ("grass-clump", "nature_pack/Grass", "Clump of grass blades", 0.35),
    ("flowers", "nature_pack/Flowers", "Small cluster of flowers", 0.35),
    ("log", "nature_pack/WoodLog_Moss", "Mossy fallen log", 0.45),
    ("dog", "animals_pack/ShibaInu", "Shiba Inu dog (rigged, animated)", None),
    ("deer", "animals_pack/Deer", "Deer (rigged, animated)", None),
]
# KayKit Adventurers (CC0): chibi characters with 76 animation clips each
KAYKIT_CHARS = [
    ("kid-hooded", "Rogue_Hooded", "Chibi kid in a hooded cloak (hood up). Recolourable: coat, top, pants, boots, gloves, hair, skin"),
    ("kid", "Rogue", "Chibi kid with short hair and a short cloak. Recolourable: coat, top, pants, boots, gloves, hair, skin"),
    ("elder-mage", "Mage", "Chibi wizard / elder with a tall hat and robe"),
    ("knight", "Knight", "Chibi knight in armour"),
    ("barbarian", "Barbarian", "Chibi barbarian with a beard"),
]


def ph_entry(kind, name, pid, desc, hint=None):
    files = get_json(f"https://api.polyhaven.com/files/{pid}")
    e = {"name": name, "kind": kind, "description": desc, "license": "CC0 (Poly Haven)", "source": f"https://polyhaven.com/a/{pid}"}
    if kind == "hdri":
        f = files["hdri"]["2k"]["hdr"]
        e["files"] = [{"path": f"hdri/{name}.hdr", "url": f["url"], "size": f["size"]}]
    elif kind == "texture":
        e["files"] = []
        for key, short in (("Diffuse", "diff"), ("nor_gl", "nor_gl"), ("Rough", "rough")):
            f = files[key]["2k"]["jpg"]
            e["files"].append({"path": f"textures/{name}_{short}.jpg", "url": f["url"], "size": f["size"]})
    else:
        g = files["gltf"]["1k"]["gltf"]
        w, d, h = (round(x / 1000, 2) for x in get_json(f"https://api.polyhaven.com/info/{pid}")["dimensions"])
        e["hint"] = f"{w} x {d} m footprint, {h} m tall at scale 1"
        e["files"] = [{"path": f"models/{name}/{pid}.gltf", "url": g["url"], "size": g["size"]}]
        e["resources"] = {}
        for rel, f in sorted(g["include"].items()):
            path = f"models/{name}/{rel}"
            e["files"].append({"path": path, "url": f["url"], "size": f["size"]})
            e["resources"][rel] = path
    return e


def main():
    out = []
    for n, pid, d in HDRIS:
        out.append(ph_entry("hdri", n, pid, d))
    for n, pid, d in TEXTURES:
        out.append(ph_entry("texture", n, pid, d))
    for n, pid, d, h in PH_MODELS:
        out.append(ph_entry("model", n, pid, d, h))
    for n, f, d, h in QUAT_MODELS:
        url = f"{QUAT}/public/glb/{f}.glb"
        e = {"name": n, "kind": "model", "description": d,
             "files": [{"path": f"models/{n}.glb", "url": url, "size": head_size(url)}],
             "license": "CC0 (Quaternius)", "source": "https://quaternius.com"}
        if h:
            e["height"] = h
            e["hint"] = f"about {h} m tall at scale 1"
        out.append(e)
    for n, f, d in KAYKIT_CHARS:
        url = f"{KAYKIT}/addons/kaykit_character_pack_adventures/Characters/gltf/{f}.glb"
        out.append({"name": n, "kind": "character", "description": d, "rig": "kaykit",
                    "files": [{"path": f"characters/{n}.glb", "url": url, "size": head_size(url)}],
                    "license": "CC0 (KayKit, Kay Lousberg)", "source": "https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0"})
    body = json.dumps(out, indent=1, ensure_ascii=False)
    OUT.write_text(
        "// Generated by dev/gen-pack-v2.py - do not edit by hand.\n"
        "// 3D asset pack v2: Poly Haven 2k HDRIs and textures, Poly Haven 1k props,\n"
        "// Quaternius low-poly nature/animals and KayKit chibi characters (all CC0).\n"
        "import type { AssetDef } from \"./assets3d\";\n\n"
        f"export const PACK_V2_ASSETS: AssetDef[] = {body};\n"
    )
    total = sum(f["size"] for e in out for f in e["files"])
    print(f"{len(out)} assets, {sum(len(e['files']) for e in out)} files, {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
