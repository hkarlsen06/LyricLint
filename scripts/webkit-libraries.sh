#!/usr/bin/env bash
# Saves the files that installing WebKit's Ubuntu packages adds to a CI runner, and
# restores them on another runner of the same image without running dpkg. See docs/ci.md.
#
#   mark          before the install: note the time
#   save <file>   after it: archive every system file changed since the mark
#   restore <file>
set -euo pipefail

marker="${RUNNER_TEMP:?}/before-webkit-libraries"

case "$1" in
mark)
	touch "$marker"
	# A file written in the same clock tick as the mark would not count as newer.
	sleep 1
	;;
save)
	mkdir -p "$(dirname "$2")"
	# dpkg restores each file's packaged mtime, so only its ctime shows the install.
	# /var/lib/dpkg comes too, so apt still knows what is installed.
	# The runner's own SDKs are most of /usr and hold nothing apt installs; walking them
	# takes over a minute.
	sudo find /usr /etc /var/lib/dpkg /var/cache/fontconfig -xdev \
		\( -path /usr/local -o -path /usr/share/dotnet -o -path /usr/share/swift -o -path /usr/share/miniconda \) -prune \
		-o -cnewer "$marker" -print0 > "$marker.list"
	sudo tar --create --use-compress-program 'zstd -T0' --file "$2" \
		--no-recursion --null --files-from "$marker.list"
	sudo chown "$USER" "$2"
	;;
restore)
	sudo tar --extract --zstd --preserve-permissions --file "$2" --directory /
	sudo ldconfig
	;;
*)
	echo "Usage: $0 mark | save <file> | restore <file>" >&2
	exit 1
	;;
esac
