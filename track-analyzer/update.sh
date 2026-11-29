#!/bin/bash
# Werkt deze map bij naar de nieuwste versie van de Track Analyzer.
# Gebruik:  bash update.sh
#
# - Haalt alleen de branch op met de analyzer (tijdelijke map, wordt daarna opgeruimd)
# - Overschrijft alleen de bestanden van de analyzer; andere bestanden in deze map blijven staan
# - Bewaart de vorige versie in .backup/ (alleen de laatste)
# - Je analyses staan in de browser en blijven bewaard; sleep je tracks daarna wel opnieuw in
#
# Instelbaar via omgevingsvariabelen: TA_REPO, TA_BRANCH

{ # alles tussen accolades wordt eerst ingelezen, zodat het script zichzelf veilig kan vervangen
  set -euo pipefail

  REPO="${TA_REPO:-https://github.com/kimmeulenberg-debug/dj-jakob.git}"
  BRANCH="${TA_BRANCH:-claude/dreamy-cannon-swsyfl}"
  SUBDIR="track-analyzer"
  DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

  if ! command -v git >/dev/null 2>&1; then
    echo "Git is niet gevonden. Installeer eerst de Xcode command line tools:  xcode-select --install" >&2
    exit 1
  fi

  TMP="$(mktemp -d "${TMPDIR:-/tmp}/track-analyzer-update.XXXXXX")"
  trap 'rm -rf "$TMP"' EXIT

  echo "Nieuwste versie ophalen (branch $BRANCH)..."
  if ! git clone --quiet --branch "$BRANCH" --single-branch --depth 1 "$REPO" "$TMP/repo" 2>"$TMP/err"; then
    echo "Ophalen is mislukt:" >&2
    sed 's/^/  /' "$TMP/err" >&2
    echo "Controleer je internetverbinding en of je bij GitHub bent ingelogd." >&2
    exit 1
  fi

  SRC="$TMP/repo/$SUBDIR"
  if [ ! -f "$SRC/index.html" ] || [ ! -f "$SRC/player.js" ]; then
    echo "De opgehaalde map '$SUBDIR' ziet er niet compleet uit; er is niets aangepast." >&2
    exit 1
  fi

  NEW="$(git -C "$TMP/repo" rev-parse --short HEAD)"
  OLD="$(cat "$DIR/.version" 2>/dev/null || echo onbekend)"
  if [ "$NEW" = "$OLD" ]; then
    echo "Je hebt al de nieuwste versie ($NEW). Er is niets gewijzigd."
    exit 0
  fi

  # back-up van de bestanden die we gaan overschrijven
  rm -rf "$DIR/.backup"
  mkdir -p "$DIR/.backup"
  (cd "$SRC" && find . -type f | while read -r f; do
    if [ -f "$DIR/$f" ]; then mkdir -p "$DIR/.backup/$(dirname "$f")"; cp -p "$DIR/$f" "$DIR/.backup/$f"; fi
  done)

  cp -R "$SRC/." "$DIR/"
  echo "$NEW" > "$DIR/.version"
  chmod +x "$DIR/update.sh"

  echo "Bijgewerkt: $OLD -> $NEW"
  echo "De vorige versie staat in $DIR/.backup"
  echo "Ververs de pagina in je browser met Cmd+Shift+R en sleep je tracks opnieuw in."
  exit 0
}
