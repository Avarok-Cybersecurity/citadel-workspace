#!/usr/bin/env bash
# The member's computer: an Ubuntu 24.04 in a folder, with what an Ubuntu desktop has that the
# package and its helper meet: systemd, systemd-resolved, polkit, nftables, notify-send (this network
# has no package archive, so all the .deb recommends is here before it), and a person who is an
# administrator: the user who runs this with sudo, as whom their browser runs too (page-host.sh), and
# the agent answers its own user's programs only. Root, Linux.
#
#   make-computer.sh <new folder> <file for the person's password>
set -euo pipefail
[ $# = 2 ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: make-computer.sh <new folder> <password file>" >&2; exit 2; }
DIR="$1" PASSWORD_FILE="$2"
[ ! -e "$DIR" ] || { echo "$DIR is there already" >&2; exit 2; }
debootstrap --variant=minbase --components=main,universe \
  --include=systemd,systemd-sysv,systemd-resolved,libpam-systemd,dbus,polkitd,pkexec,sudo,iproute2,nftables,ca-certificates,curl,libnotify-bin \
  noble "$DIR" http://azure.archive.ubuntu.com/ubuntu > "$DIR.log" 2>&1 || { tail -n 30 "$DIR.log" >&2; exit 1; }
# Before the resolver's package first runs there is no stub file: the link is what an installed
# Ubuntu has.
ln -sf ../run/systemd/resolve/stub-resolv.conf "$DIR/etc/resolv.conf"
echo citadel-computer > "$DIR/etc/hostname"
chroot "$DIR" useradd --create-home --uid "$SUDO_UID" --groups sudo --shell /bin/bash member
(umask 077; openssl rand -hex 12 > "$PASSWORD_FILE")
printf 'member:%s\n' "$(cat "$PASSWORD_FILE")" | chroot "$DIR" chpasswd
chroot "$DIR" systemctl enable systemd-networkd systemd-resolved >/dev/null 2>&1
