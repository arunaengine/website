// The lines a person copies to mount a bucket, as the node's docs/deployment.md gives them.
// No secret is ever part of a line: SMB asks for the key's secret, NFS needs none.

export type System = 'windows' | 'mac' | 'linux'

// Reads /etc/tlshd.conf and prints it with the certificate and key in [authenticate.client].
// Exit 0: changed, 10: already set, 3: the section names other files (printed instead).
const TLS_CHECK = String.raw`function value(line) { sub(/^[^=]*=[ \t]*/, "", line); sub(/[ \t\r]+$/, "", line); return line }
{ lines[++n] = $0 }
/^[ \t]*\[/ { section = $0; gsub(/[ \t\r]/, "", section); if (section == "[authenticate.client]" && !head) head = n }
section == "[authenticate.client]" && /^[ \t]*x509\.certificate[ \t]*=/ { if (value($0) == cert) hascert = 1; else other = other "x509.certificate= " value($0) "\n" }
section == "[authenticate.client]" && /^[ \t]*x509\.private_key[ \t]*=/ { if (value($0) == key) haskey = 1; else other = other "x509.private_key= " value($0) "\n" }
END {
  if (other != "") { printf "%s", other; exit 3 }
  for (i = 1; i <= n; i++) {
    print lines[i]
    if (i == head && !hascert) print "x509.certificate= " cert
    if (i == head && !haskey) print "x509.private_key= " key
  }
  if (!head) { if (n) print ""; print "[authenticate.client]"; print "x509.certificate= " cert; print "x509.private_key= " key }
  if (head && hascert && haskey) exit 10
}`

/**
 * The client side of NFS with mutual TLS (ktls-utils). Only missing settings are added to
 * [authenticate.client]; other certificate or key files there stop it before tlshd restarts.
 * A stop ends with a nonzero status from a subshell, so a script fails and a terminal stays open.
 */
export const TLS_SETUP = [
  'sudo touch /etc/tlshd.conf',
  `tlshd_conf=$(sudo awk -v cert=/etc/aruna/host.crt -v key=/etc/aruna/host.key '${TLS_CHECK}' /etc/tlshd.conf); tlshd_state=$?`,
  'case $tlshd_state in',
  `  0) printf '%s\\n' "$tlshd_conf" | sudo tee /etc/tlshd.conf >/dev/null && sudo systemctl restart tlshd ;;`,
  '  10) sudo systemctl restart tlshd ;;',
  "  3) ( printf '%s\\n' \"$tlshd_conf\" >&2; echo '[authenticate.client] in /etc/tlshd.conf names the files above. Set them to /etc/aruna/host.crt and /etc/aruna/host.key, then run these lines again.' >&2; exit 3 ) ;;",
  "  *) ( echo '/etc/tlshd.conf could not be read.' >&2; exit 1 ) ;;",
  'esac',
].join('\n')

const NFS_OPTIONS = 'nfsvers=4.1,xprtsec=mtls,hard'

/** A local folder name for a bucket and folder, such as /mnt/lab-data-raw. */
export function mountFolder(bucket: string, prefix?: string | null): string {
  const name = `${bucket}${prefix ? `-${prefix}` : ''}`.replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '')
  return `/mnt/${name}`
}

export function nfsLines(server: string, mountId: string, folder: string) {
  const source = `${server}:/m/${mountId}`
  return {
    mount: `sudo mkdir -p ${folder}\nsudo mount -t nfs -o ${NFS_OPTIONS} ${source} ${folder}`,
    fstab: `${source} ${folder} nfs ${NFS_OPTIONS},_netdev 0 0`,
    unmount: `sudo umount ${folder}`,
  }
}

function trimmed(prefix?: string | null): string {
  return (prefix ?? '').replace(/^\/+|\/+$/g, '')
}

export function smbLines(system: Exclude<System, 'linux'>, server: string, bucket: string, accessKey: string, prefix?: string | null) {
  const folder = trimmed(prefix)
  if (system === 'windows') {
    const share = `\\\\${server}\\${bucket}${folder ? `\\${folder.replace(/\//g, '\\')}` : ''}`
    // The lines are for PowerShell: the share is one verbatim literal, whatever signs a folder holds.
    const word = quoted(share, 'windows')
    // `*` takes the next free drive letter; the share name disconnects it again.
    return { address: share, connect: `net use * ${word} /user:${accessKey} /persistent:no`, disconnect: `net use ${word} /delete` }
  }
  const local = `~/${bucket}`
  // The folder belongs to the address. Each part is fully URL encoded, so it is one shell word too.
  const encode = (part: string) => encodeURIComponent(part).replace(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
  const path = `${bucket}${folder ? `/${folder.split('/').map(encode).join('/')}` : ''}`
  return {
    address: `smb://${server}/${path}`,
    connect: `mkdir -p ${local}\nmount_smbfs //${accessKey}@${server}/${path} ${local}`,
    disconnect: `umount ${local}`,
  }
}

// A word for the shell of the system. PowerShell always gets a verbatim literal, and reads the four
// typographic single quotes as quotes too, so each of those is doubled like the plain one.
function quoted(word: string, system: System): string {
  if (system === 'windows') return `'${word.replace(/['\u2018\u2019\u201a\u201b]/g, (quote) => quote + quote)}'`
  return /^[\w./:@=+-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`
}

/**
 * `aruna-cli mount` over the HTTPS tunnel of the node that holds the bucket (apps/cli mount.rs). On
 * Windows `mount` names the SMB driver and `cloud` the Cloud Files one. `manual` starts only the
 * tunnel with a long-lived key that lives for that one run: in a subshell, or in a PowerShell script
 * block whose `finally` puts back what was set before. Its secret is asked for, never written, and none stops it.
 */
export function tunnelLines(system: System, api: string, nodeId: string, bucket: string, prefix: string | null, readOnly: boolean, accessKey?: string, smbReadOnly = readOnly) {
  const folder = trimmed(prefix)
  const target = quoted(folder ? `${bucket}/${folder}` : bucket, system)
  const build = (ro: boolean) => ['aruna-cli mount', target, ...(nodeId ? [`--node ${quoted(nodeId, system)}`] : []), ...(ro ? ['--read-only'] : [])].join(' ')
  const plain = build(readOnly)
  const windows = system === 'windows'
  const mount = windows ? `${build(readOnly || smbReadOnly)} --driver smb` : build(readOnly || smbReadOnly)
  const key = quoted(accessKey ?? '', system)
  const manual = windows
    ? [
      '& {',
      '  $arunaSaved = @{ ARUNA_MOUNT_ACCESS_KEY = $env:ARUNA_MOUNT_ACCESS_KEY; ARUNA_MOUNT_SECRET_KEY = $env:ARUNA_MOUNT_SECRET_KEY }',
      '  try {',
      `    $env:ARUNA_MOUNT_ACCESS_KEY = ${key}`,
      "    $env:ARUNA_MOUNT_SECRET_KEY = [Net.NetworkCredential]::new('', (Read-Host -AsSecureString 'Secret')).Password",
      "    if (-not $env:ARUNA_MOUNT_SECRET_KEY) { throw 'No secret given.' }",
      `    ${mount} --no-mount`,
      '  } finally {',
      '    foreach ($arunaName in $arunaSaved.Keys) {',
      '      if ($null -eq $arunaSaved[$arunaName]) { Remove-Item "Env:$arunaName" -ErrorAction SilentlyContinue } else { Set-Item "Env:$arunaName" $arunaSaved[$arunaName] }',
      '    }',
      '  }',
      '}',
    ]
    : [
      '(',
      `  export ARUNA_MOUNT_ACCESS_KEY=${key}`,
      "  printf 'Secret: '",
      "  IFS= read -rs ARUNA_MOUNT_SECRET_KEY && [ -n \"$ARUNA_MOUNT_SECRET_KEY\" ] || { echo; echo 'No secret given.' >&2; exit 1; }",
      '  echo',
      '  export ARUNA_MOUNT_SECRET_KEY',
      `  ${mount} --no-mount`,
      ')',
    ]
  return {
    login: `aruna-cli login --api ${quoted(api, system)}`,
    mount,
    cloud: windows ? `${plain} --driver cloud-files` : null,
    manual: accessKey ? manual.join('\n') : null,
  }
}

/** Key, certificate and the signed enrollment text, made on the computer; the key never leaves it. */
export function enrollLines(userId: string, rotate: boolean) {
  const base = rotate ? 'host-new' : 'host'
  const certificate = `sudo openssl req -new -x509 -key /etc/aruna/${base}.key -out /etc/aruna/${base}.crt -days 365 -subj "/CN=$(hostname)"`
  // A first enrollment keeps a key and certificate the computer already has; only a rotation replaces them.
  const make = [
    'sudo mkdir -p /etc/aruna',
    ...(rotate
      ? [`sudo openssl genpkey -algorithm ed25519 -out /etc/aruna/${base}.key`, certificate]
      : [
        `sudo test -s /etc/aruna/${base}.key || { sudo openssl genpkey -algorithm ed25519 -out /etc/aruna/${base}.key && sudo rm -f /etc/aruna/${base}.crt; }`,
        `sudo test -s /etc/aruna/${base}.crt || ${certificate}`,
      ]),
    `cat /etc/aruna/${base}.crt`,
  ].join('\n')
  const sign = [
    `FP=$(openssl x509 -in /etc/aruna/${base}.crt -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum | cut -d" " -f1)`,
    `printf "aruna-nfs-host-enroll-v1:${userId}:%s" "$FP" > ~/aruna-enroll.txt`,
    `sudo openssl pkeyutl -sign -inkey /etc/aruna/${base}.key -rawin -in ~/aruna-enroll.txt | base64 -w0; echo`,
  ].join('\n')
  return { make, sign }
}

export const ROTATE_FINISH = [
  'sudo mv /etc/aruna/host-new.key /etc/aruna/host.key',
  'sudo mv /etc/aruna/host-new.crt /etc/aruna/host.crt',
  'sudo systemctl restart tlshd',
].join('\n')

/** The notebook cell that lists the mounted folder. */
export function notebookCell(folder: string | null, bucket: string): string {
  const path = folder ? `Path("${folder}")` : `Path.home() / "Aruna" / "${bucket}"`
  return ['from pathlib import Path', ...(folder ? [] : ['# Use the folder or drive from step 1']), `folder = ${path}`, 'sorted(p.name for p in folder.iterdir())'].join('\n')
}

/** The DockerSpawner volume that gives each user's server the folder the hub mounted. */
export function hubVolume(hostFolder: string, bucket: string, readOnly: boolean): string {
  return `c.DockerSpawner.volumes = {\n    "${hostFolder}": {"bind": "/home/jovyan/aruna/${bucket}", "mode": "${readOnly ? 'ro' : 'rw'}"},\n}`
}
