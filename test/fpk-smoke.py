"""Validate the contents and checksums of a built FPK."""

import argparse
import configparser
import hashlib
import io
import json
import re
import struct
import tarfile
from pathlib import Path, PurePosixPath


ROOT = Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_manifest(data):
    return dict(line.split("=", 1) for line in data.decode("utf-8").splitlines()
                if line and not line.startswith("#"))


def file_bytes(archive, name):
    require(archive.getmember(name).isfile(), f"Expected a regular file at {name}")
    with archive.extractfile(name) as member:
        return member.read()


def check_members(archive):
    for member in archive:
        path = PurePosixPath(member.name)
        require(not path.is_absolute() and ".." not in path.parts, f"Unexpected member path {member.name}")
        require(not path.parts or path.parts[0] not in {"test", "tmp"}, f"Test data included in FPK at {member.name}")
        require(member.isfile() or member.isdir(), f"Unexpected member type at {member.name}")


def verify(package, source_manifest, expected_revision=None):
    data = package.read_bytes()
    sidecar = package.with_suffix(".fpk.sha256").read_text(encoding="ascii").split()
    require(sidecar == [hashlib.sha256(data).hexdigest(), package.name], "FPK SHA-256 mismatch")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as outer:
        check_members(outer)
        manifest = read_manifest(file_bytes(outer, "manifest"))
        require(manifest["appname"] == "appstore.rpgmaker.player", "Unexpected app name")
        require(manifest["version"] == source_manifest["version"], "Package version differs from the checkout")
        require(manifest["install_dep_apps"] == "bunjs", "Missing Bun dependency")
        require(manifest["display_name"] == "${common.displayName}", "Missing localized display name reference")
        require(manifest["desc"] == "${manifest.desc}", "Missing localized description reference")
        locales = ["de-DE", "en", "es-ES", "fr-FR", "it-IT", "ja-JP", "ko-KR", "ru-RU", "zh-CN", "zh-TW"]
        brand = re.compile(r"飞牛|飛牛|\b(?:fnnas|fnos|fygo)\b", re.IGNORECASE)
        for locale in [*locales, "en-US"]:
            text = file_bytes(outer, f"i18n/{locale}").decode("utf-8")
            translation = configparser.ConfigParser(interpolation=None)
            translation.read_string(text)
            require(translation["manifest"]["desc"].strip('" '), f"Missing description for {locale}")
            title = translation["entry"]["title"].strip('" ')
            require(title and title == translation["common"]["displayName"].strip('" '),
                    f"Inconsistent localized title for {locale}")
            require(not brand.search(text), f"Unexpected platform brand in {locale} metadata")
        require(file_bytes(outer, "i18n/en-US") == file_bytes(outer, "i18n/en"), "English locale alias differs")
        for member in outer:
            if member.isfile() and member.name.startswith("cmd/"):
                require(member.mode == 0o755 and b"\r" not in file_bytes(outer, member.name),
                        f"Invalid lifecycle script {member.name}")
        app = file_bytes(outer, "app.tgz")
        require(manifest["checksum"] == hashlib.md5(app).hexdigest(), "app.tgz checksum mismatch")
        with tarfile.open(fileobj=io.BytesIO(app), mode="r:gz") as inner:
            check_members(inner)
            for name in ["main.js", "runtime-probe.js", "http-server.js", "package.json", "server.js",
                         "public/index.html", "public/game-tools.js", "public/runner.js",
                         "public/game-locks.js", "public/locale.js", "public/ui-language.js",
                         "translation-file.js", "native-saves.js", "mtool-saves.js"]:
                require(inner.getmember(name).isfile(), f"Missing application component {name}")
            require(json.loads(file_bytes(inner, "package.json"))["type"] == "module", "Missing Node.js ESM configuration")
            html = file_bytes(inner, "public/index.html").decode("utf-8")
            require("<!-- build revision -->" not in html, "Unprocessed build revision marker")
            if expected_revision is not None:
                badges = re.findall(r'<code class="build-revision">([^<]*)</code>', html)
                require(badges == ([expected_revision] if expected_revision else []), "Unexpected build revision badge")
            retired = {"mtool-library.js", "mtool-lock-archive.js", "mtool-locks.js", "mtool-preferences.js"}
            for name in inner.getnames():
                leaf = PurePosixPath(name).name
                require(not leaf.startswith("mcenter") and leaf not in retired, f"Unexpected retired component {name}")
            for locale in locales:
                require(json.loads(file_bytes(inner, f"public/locales/{locale}.json")), f"Empty catalog for {locale}")
            entries = json.loads(file_bytes(inner, "ui/config"))[".url"]
            for entry_id, suffix in [("main", ""), ("open", "/open")]:
                entry = entries[f"{manifest['appname']}.{entry_id}"]
                require(entry["title"] == "${entry.title}", f"Missing localized title reference for {entry_id}")
                require(entry["gatewaySocket"] == "app.sock", f"Wrong gateway socket for {entry_id}")
                require(entry["gatewayPrefix"] == "/app/appstore-rpgmaker-player" + suffix,
                        f"Wrong gateway prefix for {entry_id}")
            for size, filename in [(64, "ICON.PNG"), (256, "ICON_256.PNG")]:
                icon = file_bytes(outer, filename)
                require(icon.startswith(b"\x89PNG\r\n\x1a\n") and struct.unpack("!II", icon[16:24]) == (size, size),
                        f"Invalid package icon {filename}")
                require(icon == file_bytes(inner, f"ui/images/icon_{size}.png"), f"Desktop icon {size} differs from the FPK")


def main():
    manifest = read_manifest((ROOT / "package/manifest").read_bytes())
    default = ROOT / "dist" / f'{manifest["appname"]}.{manifest["version"]}.all.fpk'
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", nargs="?", type=Path, default=default)
    parser.add_argument("--revision", help="expected build revision badge (empty string for no badge)")
    args = parser.parse_args()
    verify(args.package, manifest, args.revision)
    print(f"FPK smoke passed for {args.package.name}")


if __name__ == "__main__":
    main()
