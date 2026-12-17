# Backups and offsite copies

The server backs up every note once a day (set by `RECON_BACKUP_INTERVAL_HOURS`) and keeps the last 14 (`RECON_BACKUP_KEEP`). Each backup is a copy of the database plus every note as a plain Markdown file, in `/var/lib/reconnotes/backups`.

## Restoring

**Settings › Backups** lists the backups and what changed since each. Restore a single note or the whole library; each note's current state goes into its version history first, so a restore can be undone. **Back up now** makes one on demand, as does `node dist/index.js backup` on the server.

## An offsite copy

One disk can fail, so send each backup somewhere else too: **Settings › Backups › Offsite copy**.

| Destination | Setup |
| --- | --- |
| Another disk | A NAS share or USB drive mounted on the server, e.g. `/mnt/nas/reconnotes`; the server must be able to write there. |
| Cloud (S3) | Backblaze B2, Wasabi, Cloudflare R2, MinIO or AWS S3: endpoint, bucket and a key that can only write to that bucket. |

1. Fill in the destination and press **Test**.
2. For the cloud, set an **encryption passphrase** and keep it somewhere safe: without it the copy can't be opened.
3. Press **Save**, then **Copy the latest backup now**.

Attachments are sent once, and the last copies are kept (14 by default). To open an encrypted copy:

```bash
RECON_BACKUP_PASSPHRASE='your passphrase' node /opt/reconnotes/apps/server/dist/index.js decrypt <folder>
```

## Taking everything with you

**Settings › Export & import** downloads every note as Markdown in its folders, with pictures, files and drawings, in one zip.

## Moving to another machine, or keeping a ready-to-run copy on a NAS

Everything the server keeps is in its data folder (`/var/lib/reconnotes`): the database, attachments, settings, shares, device logins and certificates. To copy it all somewhere else, **while the server keeps running**:

```bash
sudo node /opt/reconnotes/apps/server/dist/index.js copy-data /mnt/nas/reconnotes-data
```

The database is copied consistently, mid-edit or not, and checked. Attachments never change, so running the command again only copies what's new. Old backups and downloaded tools are left out.

On the new machine, install Reconnotes, copy that folder to `/var/lib/reconnotes` (or set `RECON_DATA_DIR` to it) and start the server. Your devices just need the new address in **Settings › Sync**.

To keep a fresh copy on the NAS every night, add a cron job (`sudo crontab -e`):

```
30 3 * * * node /opt/reconnotes/apps/server/dist/index.js copy-data /mnt/nas/reconnotes-data
```

**Keep the live data folder on the server's own disk.** SQLite over a network share (NFS or SMB) can corrupt the database. The NAS is the place for copies: this one, and the offsite backups above.

## Using the app without a server, and moving to one later

With no server, the notes are only on the device. **Settings › Sharing & backups › Export everything** makes a zip there: Markdown for every note, plus an exact copy of everything (trackers, flash cards, handwriting you can still edit). Save it to iCloud Drive from the share sheet. The section shows when you last exported.

**Import** that zip on any device to restore it. It merges, so nothing is duplicated, and a note deleted on that device after the backup stays deleted. To move to a server, connect the device to the server first, then import the newest zip: everything syncs up to the server and on to your other devices.
