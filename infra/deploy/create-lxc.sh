#!/usr/bin/env bash
# Create the container for OpenFumes. Run it as root on the Proxmox node that will host it, from an unpacked package:
#
#   STORAGE=local-lvm BRIDGE=vmbr0 VLAN=123 ./release/infra/deploy/create-lxc.sh
#
# STORAGE and BRIDGE depend on the cluster. VLAN may be left out. IP is dhcp, or an address such as 192.0.2.10/24
# together with GATEWAY. NAMESERVER is Cloudflare's public DNS unless set. It creates one new unprivileged container and changes nothing else.
set -euo pipefail

: "${STORAGE:?Set STORAGE to where the disk goes. See: pvesm status --content rootdir}"
: "${BRIDGE:?Set BRIDGE to the network bridge, such as vmbr0}"
TEMPLATE_STORAGE=${TEMPLATE_STORAGE:-local}
IP=${IP:-dhcp}
# Otherwise it would use the node's own DNS server, which a fenced network may not reach.
NAMESERVER=${NAMESERVER:-1.1.1.1 1.0.0.1}
command -v pct > /dev/null || { echo "This is not a Proxmox node" >&2; exit 1; }
[ "$IP" = dhcp ] || : "${GATEWAY:?Set GATEWAY along with a fixed IP}"

pveam update > /dev/null
template=$(pveam available --section system | awk '{ print $2 }' | grep '^ubuntu-24\.04-standard_.*_amd64' | sort -V | tail -1)
[ -n "$template" ] || { echo "No Ubuntu 24.04 template to be found" >&2; exit 1; }
pveam list "$TEMPLATE_STORAGE" | grep -qF "$template" || pveam download "$TEMPLATE_STORAGE" "$template"

id=${CTID:-$(pvesh get /cluster/nextid)}
net="name=eth0,bridge=$BRIDGE,ip=$IP,firewall=1"
[ "$IP" = dhcp ] || net+=",gw=$GATEWAY"
[ -z "${VLAN:-}" ] || net+=",tag=$VLAN"

# Nesting lets systemd inside the container lock its services down. The container stays unprivileged.
pct create "$id" "$TEMPLATE_STORAGE:vztmpl/$template" \
  --hostname openfumes --ostype ubuntu --unprivileged 1 --features nesting=1 \
  --cores 1 --memory 1024 --swap 512 --rootfs "$STORAGE:10" \
  --net0 "$net" --nameserver "$NAMESERVER" --onboot 1 --description "OpenFumes, public through a Cloudflare tunnel. No inbound ports."
pct start "$id"
ready=
for _ in $(seq 30); do
  if pct exec "$id" -- getent hosts pkg.cloudflare.com > /dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
[ -n "$ready" ] || { echo "Container $id runs but cannot look up names. Check its network." >&2; exit 1; }

# The template brings both along, and neither is needed: "pct enter" opens a shell.
pct exec "$id" -- sh -c 'systemctl disable -q --now ssh.socket ssh.service postfix.service 2> /dev/null || true'
echo "OK container $id"
