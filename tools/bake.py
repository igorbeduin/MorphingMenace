"""Gera os assets da versão web a partir dos originais em assets/.

Saídas:
  build/gen/            -> arquivos servidos (blocos do mundo, atlas, áudio, telas)
  core/gen/atlas.gen.h  -> tabela de quadros do atlas (display px)
  core/gen/map.gen.h    -> bitmap de colisão 96x64, máscara de água e tamanhos do mapa
  core/gen/sfx.gen.h    -> enum dos efeitos na ordem do sprite de áudio
  build/gen/manifest.json

Decisões em docs/architecture/001-motor-web.md.
"""
import json
import math
import re
import shutil
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parent.parent
IMG = ROOT / "assets/img"
AUD = ROOT / "assets/audio"
OUT = ROOT / "build/gen"
GEN = ROOT / "core/gen"

TILE, MW, MH = 64, 96, 64
WORLD_W, WORLD_H = 6208, 3968
CHUNK = 512        # textura
INNER = 510        # conteúdo (1 px de borda repetida evita emenda com filtro linear)
SPRITE_OS = 1.5    # superamostragem dos sprites em relação ao tamanho na tela
ATLAS_W = 2048

stage = set(sys.argv[1:]) or {"map", "world", "atlas", "screens", "audio"}
if "audio" in stage:
    stage.add("sfx")


def load(p):
    return Image.open(IMG / p).convert("RGBA")


# ---------------------------------------------------------------- mapa
def read_map():
    n = [int(x) for x in re.findall(r"-?\d+", (ROOT / "assets/map/tileMap.txt").read_text())]
    assert n[0] == MW and n[1] == MH
    return np.array(n[3:3 + MW * MH]).reshape(MH, MW) != -1


def bits(a):
    flat = a.reshape(-1).astype(np.uint8)
    return np.packbits(flat, bitorder="little")


def c_array(name, arr):
    body = ",".join(str(int(v)) for v in arr)
    return f"static const unsigned char {name}[{len(arr)}]={{{body}}};\n"


def water_mask():
    """Célula de 32 px é água quando a arte da água a cobre (o original usava a caixa inteira)."""
    a = np.array(load("agua1.png").getchannel("A"))
    full = np.zeros((MH * TILE, MW * TILE), np.uint8)
    h, w = a.shape
    full[1165:1165 + h, 1110:1110 + w] = a
    c = (full > 8).reshape(MH * 2, 32, MW * 2, 32).mean(axis=(1, 3))
    return c > 0.4


def bake_map():
    t = read_map()
    w = water_mask()
    GEN.mkdir(parents=True, exist_ok=True)
    (GEN / "map.gen.h").write_text(
        "// Gerado por tools/bake.py. Não editar.\n#pragma once\n"
        f"static constexpr int MAP_W = {MW}, MAP_H = {MH}, TILE = {TILE};\n"
        f"static constexpr int WATER_CELL = {TILE // 2}, WATER_W = {MW * 2}, WATER_H = {MH * 2};\n"
        f"static constexpr float WORLD_W = {WORLD_W}.f, WORLD_H = {WORLD_H}.f;\n"
        + c_array("MAP_BITS", bits(t)) + c_array("WATER_BITS", bits(w)))


# ---------------------------------------------------------------- mundo
def rock_fill(solid, ground_cov_alpha):
    """Rocha para células sólidas sem arte: torna visível a colisão invisível do original."""
    cov = ground_cov_alpha[:MH * TILE, :MW * TILE].reshape(MH, TILE, MW, TILE).mean(axis=(1, 3)) / 255
    need = solid & (cov < 0.75)
    m = Image.fromarray((need * 255).astype(np.uint8)).resize((MW * TILE, MH * TILE), Image.NEAREST)
    rng = np.random.default_rng(2019)
    noise = Image.fromarray((rng.random((MH * 4, MW * 4)) * 255).astype(np.uint8)).resize(m.size, Image.BICUBIC)
    soft = np.array(m.filter(ImageFilter.GaussianBlur(9))).astype(int)
    edge = soft + (np.array(noise).astype(int) - 128) * 0.45
    mask = Image.fromarray(((edge > 112) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))
    # textura: miolo de rocha do próprio jogo
    src = load("ground.png").crop((4400, 640, 4400 + 560, 640 + 240)).convert("RGB")
    tile = Image.new("RGB", (1120, 480))
    for i, im in enumerate((src, src.transpose(Image.FLIP_LEFT_RIGHT), src.transpose(Image.FLIP_TOP_BOTTOM),
                            src.transpose(Image.ROTATE_180))):
        tile.paste(im, ((i % 2) * 560, (i // 2) * 240))
    tex = Image.new("RGB", m.size)
    for y in range(0, m.size[1], 480):
        for x in range(0, m.size[0], 1120):
            tex.paste(tile, (x, y))
    # sombra na borda
    inner = np.array(m.filter(ImageFilter.GaussianBlur(22))).astype(float) / 255
    shade = 0.55 + 0.45 * np.clip((inner - 0.5) * 2.2, 0, 1)
    tex = Image.fromarray((np.array(tex) * shade[..., None]).astype(np.uint8))
    tex.putalpha(mask)
    return tex


def bake_world():
    solid = read_map()
    world = Image.new("RGBA", (WORLD_W, WORLD_H), (0, 0, 0, 0))
    bg = load("BG01.png")
    world.alpha_composite(bg, (0, 0))
    # o fundo acaba em x=5750 e y=3823: o resto vira rocha escura, não vazio
    deep = Image.new("RGBA", (WORLD_W, WORLD_H), (0, 0, 0, 0))
    d = ImageDraw.Draw(deep)
    d.rectangle([0, 1310, WORLD_W, WORLD_H], fill=(10, 7, 7, 255))
    deep.alpha_composite(world)
    world = deep
    g = load("ground.png")
    gl = Image.new("RGBA", (WORLD_W, WORLD_H), (0, 0, 0, 0))
    gl.paste(g, (-385, 318))
    alpha = np.zeros((MH * TILE, MW * TILE), np.uint8)
    ga = np.array(gl.getchannel("A"))[:, :MW * TILE]
    alpha[:ga.shape[0]] = ga
    rock = rock_fill(solid, alpha).crop((0, 0, MW * TILE, WORLD_H))
    world.alpha_composite(rock, (0, 0))
    world.alpha_composite(gl)
    world.alpha_composite(load("agua1.png"), (1110, 1165))
    world.resize((WORLD_W // 4, WORLD_H // 4), Image.LANCZOS).save(ROOT / "build/world-preview.png")

    d = OUT / "w"
    shutil.rmtree(d, ignore_errors=True)
    d.mkdir(parents=True)
    cols, rows = math.ceil(WORLD_W / INNER), math.ceil(WORLD_H / INNER)
    padded = Image.new("RGBA", (cols * INNER + 2, rows * INNER + 2), (0, 0, 0, 0))
    padded.paste(world, (1, 1))
    total, opaque = 0, []
    for y in range(rows):
        for x in range(cols):
            c = padded.crop((x * INNER, y * INNER, x * INNER + CHUNK, y * INNER + CHUNK))
            amin = c.getchannel("A").getextrema()[0]
            opaque.append(int(amin == 255))
            f = d / f"{x}_{y}.webp"
            (c.convert("RGB") if amin == 255 else c).save(f, quality=78, method=6, alpha_quality=80)
            total += f.stat().st_size
    thumb = world.resize((WORLD_W // 16, WORLD_H // 16), Image.LANCZOS)
    thumb.save(OUT / "thumb.webp", quality=70, method=6)
    stars = Image.open(IMG / "StarsBackground.jpg").convert("RGB")
    stars.save(OUT / "stars.webp", quality=70, method=6)
    print("mundo", cols, rows, total // 1024, "KB")
    return {"cols": cols, "rows": rows, "inner": INNER, "w": WORLD_W, "h": WORLD_H, "opaque": opaque}


# ---------------------------------------------------------------- atlas
SHEETS = [
    # nome, arquivo, quadros, escala original
    ("BABY", "char/baby.png", 22, 1 / 14),
    ("ADULT", "char/adulto.png", 17, 1 / 7.3636),
    ("FISH", "char/aquatico.png", 6, 1 / 10.3636),
    ("ENTO1", "char/alien1_complete_movement.png", 17, 0.18),
    ("ENTO2", "char/alien2.png", 6, 0.1),
    ("MORPH", "char/transformation_animation.png", 6, 0.18),
    ("BOSS", "char/hivemind.png", 1, 1.0),
    ("CORE", "char/hivemind_core.png", 1, 0.24),
    ("ACID", "char/hivemind_projectile.png", 2, 0.2),
    ("LIFE", "gui/life_sprites.png", 3, 0.2),
    ("INFL", "gui/influence_sprites.png", 4, 0.2),
    ("BONE", "gui/bone dust.png", 16, 0.2),
    ("BORDER", "MinimapBorder.png", 1, 0.3),
    ("DOT", "map_dot.png", 1, 0.15),
]


def premul_resize(im, size):
    a = np.array(im).astype(np.float32) / 255
    a[..., :3] *= a[..., 3:4]
    chans = [Image.fromarray(a[..., i]).resize(size, Image.LANCZOS) for i in range(4)]
    r = np.clip(np.stack([np.array(c) for c in chans], -1), 0, 1)
    al = r[..., 3:4]
    rgb = np.where(al > 1e-4, r[..., :3] / np.maximum(al, 1e-4), 0)
    return Image.fromarray((np.concatenate([np.clip(rgb, 0, 1), al], -1) * 255 + 0.5).astype(np.uint8))


def bake_atlas():
    frames, sheets = [], []
    for name, f, n, sc in SHEETS:
        im = load(f)
        fw = im.width // n
        os_ = {"BOSS": 1.0, "BORDER": 1.25, "BONE": 0.6}.get(name, SPRITE_OS)
        sheets.append((name, len(frames), n, fw * sc, im.height * sc))
        for i in range(n):
            c = im.crop((i * fw, 0, (i + 1) * fw, im.height))
            bb = c.getchannel("A").point(lambda v: 255 if v > 6 else 0).getbbox() or (0, 0, 1, 1)
            k = sc * os_
            w, h = max(1, round((bb[2] - bb[0]) * k)), max(1, round((bb[3] - bb[1]) * k))
            s = premul_resize(c.crop(bb), (w, h))
            frames.append(dict(im=s, ox=bb[0] * sc, oy=bb[1] * sc, dw=w / os_, dh=h / os_))
    # pixel branco (retângulos coloridos)
    sheets.append(("WHITE", len(frames), 1, 1, 1))
    frames.append(dict(im=Image.new("RGBA", (4, 4), (255, 255, 255, 255)), ox=0, oy=0, dw=1, dh=1))
    order = sorted(range(len(frames)), key=lambda i: -frames[i]["im"].height)
    x = y = rowh = 0
    for i in order:
        s = frames[i]["im"]
        if x + s.width + 4 > ATLAS_W:
            x, y, rowh = 0, y + rowh, 0
        frames[i]["x"], frames[i]["y"] = x + 2, y + 2
        x += s.width + 4
        rowh = max(rowh, s.height + 4)
    h = math.ceil((y + rowh) / 4) * 4
    atlas = Image.new("RGBA", (ATLAS_W, h), (0, 0, 0, 0))
    for f in frames:
        atlas.paste(f["im"], (f["x"], f["y"]))
    OUT.mkdir(parents=True, exist_ok=True)
    atlas.save(OUT / "atlas.webp", quality=88, method=6, alpha_quality=95)
    u = lambda v, t: round(v / t * 65535)
    import hashlib
    digest = hashlib.sha256((OUT / "atlas.webp").read_bytes()).hexdigest()
    # o build confere este hash: header e imagem têm que sair do mesmo bake
    L = ["// Gerado por tools/bake.py. Não editar.", f"// atlas.webp sha256 {digest}", "#pragma once",
         "struct AtlasFrame{unsigned short u0,v0,u1,v1;float ox,oy,w,h;};",
         "struct AtlasSheet{unsigned short first,count;float w,h;};",
         "enum SheetId{" + ",".join(f"S_{s[0]}" for s in sheets) + ",S_COUNT};",
         "static const AtlasSheet SHEETS[]={" + ",".join(
             f"{{{s[1]},{s[2]},{s[3]:.4f}f,{s[4]:.4f}f}}" for s in sheets) + "};",
         "static const AtlasFrame FRAMES[]={"]
    for f in frames:
        w, hh = f["im"].size
        L.append("{%d,%d,%d,%d,%.3ff,%.3ff,%.3ff,%.3ff}," % (
            u(f["x"], ATLAS_W), u(f["y"], h), u(f["x"] + w, ATLAS_W), u(f["y"] + hh, h), f["ox"], f["oy"], f["dw"], f["dh"]))
    L.append("};")
    GEN.mkdir(parents=True, exist_ok=True)
    (GEN / "atlas.gen.h").write_text("\n".join(L) + "\n")
    mm = load("minimap.png").convert("RGB").resize((1438, 856), Image.LANCZOS)  # 1/4
    mm.save(OUT / "minimap.webp", quality=60, method=6)
    print("atlas", atlas.size, (OUT / "atlas.webp").stat().st_size // 1024, "KB", len(frames), "quadros")


# ---------------------------------------------------------------- telas
def bake_screens():
    OUT.mkdir(parents=True, exist_ok=True)
    m = load("MENU INICIAL pt.png").convert("RGB").resize((1600, 900), Image.LANCZOS)
    # "SAIR" não faz sentido no navegador: cobre com a rocha vizinha (a original segue em assets/)
    x0, y0, x1, y1 = 680, 706, 822, 760
    patch = m.crop((x0 - 190, y0, x1 - 190, y1))
    mask = Image.new("L", patch.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([6, 6, patch.width - 7, patch.height - 7], 12, fill=255)
    m.paste(patch, (x0, y0), mask.filter(ImageFilter.GaussianBlur(4)))
    m.save(OUT / "title.webp", quality=74, method=6)
    m.resize((960, 540), Image.LANCZOS).save(OUT / "title-s.webp", quality=70, method=6)
    for src, dst in (("derrota1.png", "lose"), ("vitoria_fixed.png", "win"), ("tela.png", "loading")):
        im = load(src).convert("RGB")
        if im.height > 700:
            im = im.crop((0, 140, 1024, 740))
        im.save(OUT / f"{dst}.webp", quality=78, method=6)
    ic = load("gui/life_sprites.png").crop((0, 0, 1024, 1024))
    ic = ic.crop(ic.getbbox())
    for s in (32, 180, 512):
        c = Image.new("RGBA", (s, s), (34, 10, 44, 255))
        k = s * 0.8 / max(ic.size)
        r = ic.resize((round(ic.width * k), round(ic.height * k)), Image.LANCZOS)
        c.alpha_composite(r, ((s - r.width) // 2, (s - r.height) // 2))
        c.convert("RGB").save(OUT / f"icon-{s}.png", optimize=True)


# ---------------------------------------------------------------- áudio
MUSIC = {
    "baby": "Tema A forma bebê testar loop.ogg",
    "adult": "Tema A2 - Forma adulta 1° inimigo teste loop.ogg",
    "water": "tema caverna água A ( forma bebê) 30s.ogg",
    "boss": "tema chefão.ogg",
}
# Efeitos na ordem do sprite de áudio; o nome vira o enum Sfx de core/gen/sfx.gen.h
SFX = [
    ("E_IDLE1", "alien1/alien 1 - idle 1.ogg"), ("E_IDLE2", "alien1/alien 1 - idle 2.ogg"),
    ("E_WALK", "alien1/alien 1 - andar.ogg"), ("E_ATK", "alien1/alien 1 - ataque 1.ogg"),
    ("E_HURT", "alien1/alien 1 - dano.ogg"), ("SWIM", "alien2/alien 2 - nadar.ogg"),
    ("B_HURT", "baby/baby - dano.ogg"), ("B_WALK1", "baby/baby - walk subindo.ogg"),
    ("B_WALK2", "baby/baby - walk descendo.ogg"), ("A_WALK", "adulto/adulto - gafanhoto - walk.ogg"),
    ("A_ATK1", "adulto/adulto - gafanhoto - attack 1.ogg"), ("A_ATK2", "adulto/adulto - gafanhoto - attack 2.ogg"),
    ("A_HURT", "adulto/adulto - gafanhoto - dano.ogg"), ("A_JUMP", "adulto/adulto - gafanhoto - jump.ogg"),
    ("B_DEATH", "baby/baby - death.ogg"),
]


def bake_sfx_enum():
    names = ", ".join(f"SX_{n} = {i}" for i, (n, _) in enumerate(SFX))
    GEN.mkdir(parents=True, exist_ok=True)
    (GEN / "sfx.gen.h").write_text(
        "// Gerado por tools/bake.py. Não editar.\n#pragma once\n"
        f"enum Sfx {{ {names}, SX_COUNT = {len(SFX)} }};\n")


def nfc(p):
    """O repositório guarda nomes em NFD (macOS)."""
    import unicodedata
    want = unicodedata.normalize("NFC", p)
    for f in AUD.rglob("*.ogg"):
        if unicodedata.normalize("NFC", str(f.relative_to(AUD))) == want:
            return f
    raise FileNotFoundError(p)


def ff(*a):
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", *map(str, a)], check=True)


def bake_audio():
    d = OUT / "a"
    shutil.rmtree(d, ignore_errors=True)
    d.mkdir(parents=True)
    for k, f in MUSIC.items():
        ff("-i", nfc(f), "-vn", "-map_metadata", "-1", "-c:a", "libopus", "-b:a", "56k", "-ar", "48000", d / f"{k}.webm")
        ff("-i", nfc(f), "-vn", "-map_metadata", "-1", "-c:a", "aac", "-b:a", "80k", "-movflags", "+faststart", d / f"{k}.m4a")
    sr, pcm, table = 24000, [], []
    for _, f in SFX:
        raw = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-loglevel", "error", "-i", str(nfc(f)),
                              "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"], check=True, capture_output=True).stdout
        a = np.frombuffer(raw, np.int16)
        loud = np.nonzero(np.abs(a.astype(int)) > 200)[0]
        a = a[: min(len(a), loud[-1] + sr // 20)] if len(loud) else a[: sr // 10]
        a = a[: int(sr * 1.2)]
        pos = sum(len(x) for x in pcm)
        table.append([round(pos / sr, 4), round(len(a) / sr, 4)])
        pcm += [a, np.zeros(int(sr * 0.12), np.int16)]
    wav = np.concatenate(pcm).tobytes()
    tmp = ROOT / "build/sfx.raw"
    tmp.write_bytes(wav)
    src = ["-f", "s16le", "-ar", sr, "-ac", 1, "-i", tmp]
    ff(*src, "-c:a", "libopus", "-b:a", "40k", d / "sfx.webm")
    ff(*src, "-c:a", "aac", "-b:a", "56k", "-movflags", "+faststart", d / "sfx.m4a")
    print("áudio", sum(f.stat().st_size for f in d.glob("*.webm")) // 1024, "KB webm")
    return table


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    mf = OUT / "manifest.json"
    man = json.loads(mf.read_text()) if mf.exists() else {}
    if "map" in stage:
        bake_map()
    if "world" in stage:
        man["world"] = bake_world()
    if "atlas" in stage:
        bake_atlas()
    if "screens" in stage:
        bake_screens()
    if "sfx" in stage:
        bake_sfx_enum()
    if "audio" in stage:
        man["sfx"] = bake_audio()
    mf.write_text(json.dumps(man, separators=(",", ":")))
