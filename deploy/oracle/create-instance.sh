#!/usr/bin/env bash
# Create the Always Free ARM server on Oracle Cloud from the laptop, with the OCI CLI.
#   oci session authenticate --profile-name DEFAULT --region <region>   # once, browser login
#   bash deploy/oracle/create-instance.sh                               # prints the public IP
# Safe to re-run: the network and the instance are found by name and reused, never duplicated.
# "Out of host capacity" is normal for free ARM servers: it retries every availability
# domain until one has room (Ctrl+C to stop; re-running picks up where it left off).
set -euo pipefail
NAME=${NAME:-shorts}
OCPUS=${OCPUS:-4}
MEM_GB=${MEM_GB:-24}
BOOT_GB=${BOOT_GB:-100}
SHAPE=VM.Standard.A1.Flex
SSH_PUB=${SSH_PUB:-$HOME/.ssh/id_ed25519.pub}
RETRY_SECONDS=${RETRY_SECONDS:-60}
export OCI_CLI_AUTH=${OCI_CLI_AUTH:-security_token}
export OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING=True

TENANCY=$(sed -n 's/^tenancy *= *//p' ~/.oci/config | head -1)
[ -n "$TENANCY" ] || { echo "No tenancy in ~/.oci/config: run 'oci session authenticate' first." >&2; exit 1; }
C=$TENANCY # root compartment
q() { oci "$@" --all --query "$QUERY" --raw-output 2>/dev/null || true; }
first_id() { QUERY="data[?\"display-name\"=='$2' && \"lifecycle-state\"!='TERMINATED' && \"lifecycle-state\"!='TERMINATING'] | [0].id" q $1; }

echo "== Network"
VCN=$(first_id "network vcn list --compartment-id $C" "$NAME-vcn")
[ -n "$VCN" ] && [ "$VCN" != null ] || VCN=$(oci network vcn create --compartment-id "$C" --display-name "$NAME-vcn" \
  --cidr-blocks '["10.0.0.0/16"]' --dns-label shorts --wait-for-state AVAILABLE --query data.id --raw-output)
IGW=$(first_id "network internet-gateway list --compartment-id $C --vcn-id $VCN" "$NAME-igw")
[ -n "$IGW" ] && [ "$IGW" != null ] || IGW=$(oci network internet-gateway create --compartment-id "$C" --vcn-id "$VCN" \
  --display-name "$NAME-igw" --is-enabled true --wait-for-state AVAILABLE --query data.id --raw-output)
RT=$(oci network vcn get --vcn-id "$VCN" --query 'data."default-route-table-id"' --raw-output)
oci network route-table update --rt-id "$RT" --force \
  --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW\"}]" >/dev/null
SUBNET=$(first_id "network subnet list --compartment-id $C --vcn-id $VCN" "$NAME-subnet")
[ -n "$SUBNET" ] && [ "$SUBNET" != null ] || SUBNET=$(oci network subnet create --compartment-id "$C" --vcn-id "$VCN" \
  --display-name "$NAME-subnet" --cidr-block 10.0.0.0/24 --dns-label pub --wait-for-state AVAILABLE --query data.id --raw-output)
echo "   vcn/subnet ready (only SSH is open; the site goes out through the Cloudflare Tunnel)"

instance_ip() {
  local vnic
  vnic=$(oci compute vnic-attachment list --compartment-id "$C" --instance-id "$1" --query 'data[0]."vnic-id"' --raw-output)
  oci network vnic get --vnic-id "$vnic" --query 'data."public-ip"' --raw-output
}

INST=$(first_id "compute instance list --compartment-id $C" "$NAME")
if [ -z "$INST" ] || [ "$INST" = null ]; then
  IMAGE=$(oci compute image list --compartment-id "$C" --operating-system "Canonical Ubuntu" --operating-system-version 24.04 \
    --shape "$SHAPE" --sort-by TIMECREATED --sort-order DESC --query 'data[0].id' --raw-output)
  mapfile -t ADS < <(oci iam availability-domain list --compartment-id "$C" --query 'data[].name' --raw-output | tr -d '[]", ' | grep .)
  echo "== Server: $SHAPE $OCPUS OCPU / ${MEM_GB} GB, Ubuntu 24.04 ARM, ${BOOT_GB} GB disk (${#ADS[@]} availability domains)"
  attempt=0
  while [ -z "$INST" ] || [ "$INST" = null ]; do
    # Browser-login tokens last 1 h; keep refreshing them during a long capacity hunt (works for 24 h).
    [ "$OCI_CLI_AUTH" = security_token ] && { oci session refresh >/dev/null 2>&1 || true; }
    for AD in "${ADS[@]}"; do
      attempt=$((attempt + 1))
      if out=$(oci compute instance launch --compartment-id "$C" --availability-domain "$AD" --display-name "$NAME" \
          --shape "$SHAPE" --shape-config "{\"ocpus\":$OCPUS,\"memoryInGBs\":$MEM_GB}" \
          --image-id "$IMAGE" --boot-volume-size-in-gbs "$BOOT_GB" --subnet-id "$SUBNET" --assign-public-ip true \
          --ssh-authorized-keys-file "$SSH_PUB" --wait-for-state RUNNING --query data.id --raw-output 2>&1); then
        INST=$(tail -1 <<<"$out"); break
      fi
      if grep -qiE 'out of (host )?capacity|InternalError|TooManyRequests' <<<"$out"; then
        echo "   $(date +%T) try $attempt: no capacity in ${AD##*:}"
      else
        echo "$out" >&2; exit 1
      fi
    done
    [ -n "$INST" ] && [ "$INST" != null ] || sleep "$RETRY_SECONDS"
  done
else
  echo "== Server '$NAME' already exists"
fi

IP=$(instance_ip "$INST")
echo "== Public IP: $IP"
echo "Next: bash deploy/oracle/bootstrap.sh ubuntu@$IP && bash deploy/oracle/migrate.sh ubuntu@$IP"
