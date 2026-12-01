import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { enrollLines, hubVolume, mountFolder, nfsLines, notebookCell, smbLines, TLS_SETUP, tunnelLines } from './commands'

describe('mount lines', () => {
  it('mounts the export of a mount id with mutual TLS', () => {
    const folder = mountFolder('plant-raw', 'reads/2026/')
    expect(folder).toBe('/mnt/plant-raw-reads-2026')
    const lines = nfsLines('node.example', '01MOUNT', folder)
    expect(lines.mount).toContain('mount -t nfs -o nfsvers=4.1,xprtsec=mtls,hard node.example:/m/01MOUNT /mnt/plant-raw-reads-2026')
    expect(lines.fstab).toBe('node.example:/m/01MOUNT /mnt/plant-raw-reads-2026 nfs nfsvers=4.1,xprtsec=mtls,hard,_netdev 0 0')
  })

  it('signs in to SMB with the key as user name and never carries a secret', () => {
    const windows = smbLines('windows', 'node.example', 'plant-raw', 'AK1', 'reads/')
    expect(windows.connect).toBe("net use * '\\\\node.example\\plant-raw\\reads' /user:AK1 /persistent:no")
    expect(windows.disconnect).toBe("net use '\\\\node.example\\plant-raw\\reads' /delete")
    const mac = smbLines('mac', 'node.example', 'plant-raw', 'AK1', null)
    expect(mac.address).toBe('smb://node.example/plant-raw')
    expect(mac.connect).toContain('mount_smbfs //AK1@node.example/plant-raw ~/plant-raw')
  })

  it('keeps the chosen folder in the direct SMB lines and quotes a path with a space', () => {
    const mac = smbLines('mac', 'node.example', 'plant-raw', 'AK1', 'reads/run 1/')
    expect(mac.address).toBe('smb://node.example/plant-raw/reads/run%201')
    expect(mac.connect).toContain('mount_smbfs //AK1@node.example/plant-raw/reads/run%201 ~/plant-raw')
    const windows = smbLines('windows', 'node.example', 'plant-raw', 'AK1', 'reads/run 1')
    expect(windows.connect).toBe("net use * '\\\\node.example\\plant-raw\\reads\\run 1' /user:AK1 /persistent:no")
    expect(windows.disconnect).toBe("net use '\\\\node.example\\plant-raw\\reads\\run 1' /delete")
  })

  it('keeps a Windows folder name with PowerShell signs one verbatim literal', () => {
    const windows = smbLines('windows', 'node.example', 'plant-raw', 'AK1', "Bob's $(run) & plates; `x`")
    expect(windows.address).toBe("\\\\node.example\\plant-raw\\Bob's $(run) & plates; `x`")
    expect(windows.connect).toBe("net use * '\\\\node.example\\plant-raw\\Bob''s $(run) & plates; `x`' /user:AK1 /persistent:no")
    expect(windows.disconnect).toBe("net use '\\\\node.example\\plant-raw\\Bob''s $(run) & plates; `x`' /delete")
  })

  it('mounts with aruna-cli on the node that holds the bucket, read only when asked', () => {
    const linux = tunnelLines('linux', 'https://node-b.example/api/v1', 'n2', 'plant-raw', '/reads/2026/', true)
    expect(linux.login).toBe('aruna-cli login --api https://node-b.example/api/v1')
    expect(linux.mount).toBe('aruna-cli mount plant-raw/reads/2026 --node n2 --read-only')
    expect(linux.manual).toBeNull()
    expect(tunnelLines('mac', 'https://node-b.example/api/v1', '', 'plant-raw', null, false).mount).toBe('aruna-cli mount plant-raw')
    expect(tunnelLines('mac', 'https://node-b.example/api/v1', 'n2', 'plant-raw', "it's raw", false).mount).toBe("aruna-cli mount 'plant-raw/it'\\''s raw' --node n2")
  })

  it('gives PowerShell every value as a verbatim literal, typographic quotes doubled', () => {
    const windows = tunnelLines('windows', 'https://node-b.example/api/v1', 'n2', 'plant-raw', 'it\u2019s raw $(x)', false)
    expect(windows.login).toBe("aruna-cli login --api 'https://node-b.example/api/v1'")
    expect(windows.mount).toBe("aruna-cli mount 'plant-raw/it\u2019\u2019s raw $(x)' --node 'n2' --driver smb")
    const hostile = tunnelLines('windows', 'https://node-b.example/api/v1', 'n2', 'plant-raw', null, false, "AK1'; Remove-Item -Recurse ~ #").manual!
    expect(hostile).toContain("$env:ARUNA_MOUNT_ACCESS_KEY = 'AK1''; Remove-Item -Recurse ~ #'")
  })

  it('keeps a long-lived key to the one tunnel run and asks for its secret instead of writing it', () => {
    const mac = tunnelLines('mac', 'https://node-b.example/api/v1', 'n2', 'plant-raw', null, false, 'AK1').manual!
    expect(mac.split('\n')).toEqual([
      '(',
      '  export ARUNA_MOUNT_ACCESS_KEY=AK1',
      "  printf 'Secret: '",
      `  IFS= read -rs ARUNA_MOUNT_SECRET_KEY && [ -n "$ARUNA_MOUNT_SECRET_KEY" ] || { echo; echo 'No secret given.' >&2; exit 1; }`,
      '  echo',
      '  export ARUNA_MOUNT_SECRET_KEY',
      '  aruna-cli mount plant-raw --node n2 --no-mount',
      ')',
    ])
    const windows = tunnelLines('windows', 'https://node-b.example/api/v1', 'n2', 'plant-raw', null, true, 'AK1').manual!.split('\n')
    // A script block of its own, so its variables end with it.
    expect(windows[0]).toBe('& {')
    expect(windows.at(-1)).toBe('}')
    expect(windows[1]).toBe('  $arunaSaved = @{ ARUNA_MOUNT_ACCESS_KEY = $env:ARUNA_MOUNT_ACCESS_KEY; ARUNA_MOUNT_SECRET_KEY = $env:ARUNA_MOUNT_SECRET_KEY }')
    expect(windows).toContain("    $env:ARUNA_MOUNT_ACCESS_KEY = 'AK1'")
    expect(windows).toContain("    if (-not $env:ARUNA_MOUNT_SECRET_KEY) { throw 'No secret given.' }")
    expect(windows).toContain("    aruna-cli mount 'plant-raw' --node 'n2' --read-only --driver smb --no-mount")
    expect(windows.slice(-6)).toEqual([
      '  } finally {',
      '    foreach ($arunaName in $arunaSaved.Keys) {',
      '      if ($null -eq $arunaSaved[$arunaName]) { Remove-Item "Env:$arunaName" -ErrorAction SilentlyContinue } else { Set-Item "Env:$arunaName" $arunaSaved[$arunaName] }',
      '    }',
      '  }',
      '}',
    ])
  })

  it('names both Windows drivers, SMB for the tunnel and Cloud Files for older Windows', () => {
    const windows = tunnelLines('windows', 'https://node-b.example/api/v1', 'n2', 'plant-raw', 'reads', false)
    expect(windows.mount).toBe("aruna-cli mount 'plant-raw/reads' --node 'n2' --driver smb")
    expect(windows.cloud).toBe("aruna-cli mount 'plant-raw/reads' --node 'n2' --driver cloud-files")
    expect(tunnelLines('linux', 'https://node-b.example/api/v1', 'n2', 'plant-raw', null, false).cloud).toBeNull()
  })

  it('signs the enrollment text of the signed-in person', () => {
    const lines = enrollLines('01USER@realm', true)
    expect(lines.sign).toContain('aruna-nfs-host-enroll-v1:01USER@realm:%s')
    expect(lines.make).toContain('/etc/aruna/host-new.key')
  })

  it('reuses a key and certificate the computer has, and makes only what is missing', () => {
    const first = enrollLines('01USER@realm', false).make.split('\n')
    expect(first[1]).toBe('sudo test -s /etc/aruna/host.key || { sudo openssl genpkey -algorithm ed25519 -out /etc/aruna/host.key && sudo rm -f /etc/aruna/host.crt; }')
    expect(first[2]).toMatch(/^sudo test -s \/etc\/aruna\/host\.crt \|\| sudo openssl req -new -x509 -key \/etc\/aruna\/host\.key/)
    expect(first.filter((line) => line.startsWith('sudo openssl genpkey'))).toEqual([])
    // A rotation always makes a new pair beside the old one.
    expect(enrollLines('01USER@realm', true).make.split('\n')[1]).toBe('sudo openssl genpkey -algorithm ed25519 -out /etc/aruna/host-new.key')
  })

  it('gives the notebook and the hub the same folder', () => {
    expect(notebookCell('/home/jovyan/aruna/raw', 'raw')).toContain('Path("/home/jovyan/aruna/raw")')
    expect(notebookCell(null, 'raw')).toContain('Path.home() / "Aruna" / "raw"')
    expect(hubVolume('/mnt/raw', 'raw', true)).toContain('"mode": "ro"')
  })
})

// The TLS setup runs on a copy of tlshd.conf in a folder of its own, without sudo or systemctl.
describe('TLS setup of tlshd.conf', () => {
  const folders: string[] = []
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  })

  function run(config: string | null) {
    const folder = mkdtempSync(join(tmpdir(), 'tlshd-'))
    folders.push(folder)
    const file = join(folder, 'tlshd.conf')
    if (config !== null) writeFileSync(file, config)
    const script = TLS_SETUP.replaceAll('sudo systemctl restart tlshd', 'echo restarted').replaceAll('sudo ', '').replaceAll('/etc/tlshd.conf', file)
    // The line after the setup shows its status and that the shell itself goes on.
    const result = spawnSync('sh', ['-c', `${script}\necho "status $?"`], { encoding: 'utf8', timeout: 60_000 })
    return { config: readFileSync(file, 'utf8'), out: result.stdout, err: result.stderr }
  }

  const CERT = 'x509.certificate= /etc/aruna/host.crt'
  const KEY = 'x509.private_key= /etc/aruna/host.key'

  it('writes the whole client section into an empty or missing file', () => {
    for (const start of ['', null]) {
      const result = run(start)
      expect(result.config).toBe(`[authenticate.client]\n${CERT}\n${KEY}\n`)
      expect(result.out).toContain('restarted')
    }
  })

  it('appends the section after other sections and keeps them', () => {
    const result = run('[debug]\nloglevel=1\n')
    expect(result.config).toBe(`[debug]\nloglevel=1\n\n[authenticate.client]\n${CERT}\n${KEY}\n`)
  })

  it('leaves matching settings alone and only restarts tlshd', () => {
    const start = `[debug]\nloglevel=1\n[authenticate.client]\nx509.certificate = /etc/aruna/host.crt\n${KEY}\n`
    const result = run(start)
    expect(result.config).toBe(start)
    expect(result.out).toContain('restarted')
    expect(result.out).toContain('status 0')
    expect(result.err).toBe('')
  })

  it('adds a missing certificate or key inside the existing section only', () => {
    const result = run(`[authenticate.client]\n${KEY}\n[authenticate.server]\nx509.certificate= /srv/server.crt\n`)
    expect(result.config).toBe(`[authenticate.client]\n${CERT}\n${KEY}\n[authenticate.server]\nx509.certificate= /srv/server.crt\n`)
    expect(result.config.match(/\[authenticate\.client\]/g)).toHaveLength(1)
    expect(result.out).toContain('restarted')
  })

  it('stops on other files in the client section, changes nothing and keeps tlshd running', () => {
    const start = `[authenticate.client]\nx509.certificate= /etc/pki/other.crt\n${KEY}\n`
    const result = run(start)
    expect(result.config).toBe(start)
    expect(result.out).not.toContain('restarted')
    expect(result.out).toContain('status 3')
    expect(result.err).toContain('x509.certificate= /etc/pki/other.crt')
    expect(result.err).toContain('Set them to /etc/aruna/host.crt and /etc/aruna/host.key')
  })

  it('fails with status 1 when tlshd.conf cannot be read, and the shell goes on', () => {
    const folder = mkdtempSync(join(tmpdir(), 'tlshd-'))
    folders.push(folder)
    const script = TLS_SETUP.replaceAll('sudo systemctl restart tlshd', 'echo restarted').replaceAll('sudo ', '').replaceAll('/etc/tlshd.conf', join(folder, 'missing', 'tlshd.conf'))
    const result = spawnSync('sh', ['-c', `${script}\necho "status $?"`], { encoding: 'utf8', timeout: 60_000 })
    expect(result.stdout).toContain('status 1')
    expect(result.stdout).not.toContain('restarted')
    expect(result.stderr).toContain('could not be read.')
  })

  it('is safe to run twice', () => {
    const once = run('')
    expect(run(once.config).config).toBe(once.config)
  })
})
