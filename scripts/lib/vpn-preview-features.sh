# shellcheck shell=bash
# Sourced by scripts/build-agent-unix.sh --vpn-preview: the shipped agent's features with the VPN
# and without self-update.
features="${features/,self-update/},vpn"
