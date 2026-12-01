"""Bereitet das entpackte Higgsfield-Spiel für seine neue Projektadresse vor."""

import argparse
import json
import shutil
import tempfile
from pathlib import Path
from urllib.parse import urlsplit


ALTE_ADRESSE = "https://wallis-hop.higgsfield.app"
TEXTFORMATE = {
    ".html", ".htm", ".css", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx",
    ".json", ".webmanifest", ".svg", ".xml", ".txt",
}


def projekt_vorbereiten(quelle, ausgabe, neue_adresse):
    teile = urlsplit(neue_adresse)
    if (teile.scheme != "https" or not teile.hostname or teile.username or
            teile.password or teile.query or teile.fragment or teile.path not in ("", "/")):
        raise ValueError("Bitte die vollständige HTTPS-Adresse des neuen Spiels ohne Unterseite angeben.")
    ursprung = neue_adresse.rstrip("/")
    if ursprung == ALTE_ADRESSE:
        raise ValueError("Bitte die eigene Adresse des neu angelegten Zielprojekts verwenden.")
    if ausgabe.exists() or quelle == ausgabe or quelle in ausgabe.parents:
        raise ValueError("Der Ausgabeordner muss neu sein und ausserhalb des entpackten ZIPs liegen.")
    if not (quelle / "app/src/logic.js").is_file():
        raise ValueError("Das Skript muss neben dem app-Ordner des entpackten Spiels liegen.")

    medienliste = quelle / "Medienquellen.json"
    medien = json.loads(medienliste.read_text(encoding="utf-8")) if medienliste.exists() else {}
    ersetzungen = {ALTE_ADRESSE: ursprung}
    for eintrag in medien.get("gesichert", []) + medien.get("vorhandene_ersatzdateien", []):
        lokaler_pfad = quelle / eintrag["archivdatei"]
        if not lokaler_pfad.is_file():
            raise ValueError(f"Die Mediendatei {eintrag['archivdatei']} fehlt.")
        ersetzungen[eintrag["url"]] = ursprung + eintrag["spielpfad"]
    reihenfolge = sorted(ersetzungen.items(), key=lambda paar: len(paar[0]), reverse=True)

    def auslassen(ordner, namen):
        ignorieren = {".git", "node_modules", "__pycache__"}.intersection(namen)
        if Path(ordner) == quelle:
            ignorieren.update({"IMPORT.txt", Path(__file__).name})
        return ignorieren

    ausgabe.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ausgabe.parent) as temporaer:
        kopie = Path(temporaer) / "projekt"
        shutil.copytree(quelle, kopie, ignore=auslassen)
        for bereich in ("app/public", "app/src"):
            for datei in (kopie / bereich).rglob("*"):
                if not datei.is_file() or datei.suffix.lower() not in TEXTFORMATE:
                    continue
                daten = datei.read_bytes()
                angepasst = daten
                for vorher, nachher in reihenfolge:
                    angepasst = angepasst.replace(vorher.encode("utf-8"), nachher.encode("utf-8"))
                if angepasst != daten:
                    datei.write_bytes(angepasst)
        meta_datei = kopie / "app/src/app-meta.json"
        if meta_datei.is_file():
            meta = json.loads(meta_datei.read_text(encoding="utf-8"))
            geaendert = False
            for schluessel in ("og_image_url", "marketplace_cover_url", "favicon_url"):
                wert = meta.get(schluessel) or ""
                if wert.startswith("/") and not wert.startswith("//"):
                    meta[schluessel] = ursprung + wert
                    geaendert = True
            if geaendert:
                meta_datei.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        kopie.rename(ausgabe)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ziel-url", required=True, help="HTTPS-Adresse des neu angelegten Spiels")
    parser.add_argument("--ausgabe", required=True, type=Path, help="Neuer, separater Ausgabeordner")
    args = parser.parse_args()
    try:
        projekt_vorbereiten(Path(__file__).resolve().parent, args.ausgabe.resolve(), args.ziel_url)
    except (OSError, ValueError, KeyError) as fehler:
        parser.exit(1, f"Übernahme abgebrochen. {fehler}\n")
    print(f"Projektdateien für {args.ziel_url} vorbereitet. Ausgabe in {args.ausgabe.resolve()}")


if __name__ == "__main__":
    main()
