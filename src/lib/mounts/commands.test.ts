import { describe, expect, it } from 'vitest'
import { enrollLines, hubVolume, mountFolder, nfsLines, notebookCell, smbLines } from './commands'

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
    expect(windows.connect).toBe('net use Z: \\\\node.example\\plant-raw\\reads /user:AK1 /persistent:no')
    const mac = smbLines('mac', 'node.example', 'plant-raw', 'AK1', null)
    expect(mac.address).toBe('smb://node.example/plant-raw')
    expect(mac.connect).toContain('mount_smbfs //AK1@node.example/plant-raw ~/plant-raw')
  })

  it('signs the enrollment text of the signed-in person', () => {
    const lines = enrollLines('01USER@realm', true)
    expect(lines.sign).toContain('aruna-nfs-host-enroll-v1:01USER@realm:%s')
    expect(lines.make).toContain('/etc/aruna/host-new.key')
  })

  it('gives the notebook and the hub the same folder', () => {
    expect(notebookCell('/home/jovyan/aruna/raw', 'raw')).toContain('Path("/home/jovyan/aruna/raw")')
    expect(notebookCell(null, 'raw')).toContain('Path.home() / "Aruna" / "raw"')
    expect(hubVolume('/mnt/raw', 'raw', true)).toContain('"mode": "ro"')
  })
})
