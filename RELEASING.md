# Windows release checklist

The in-app updater follows the latest stable GitHub release. Use a plain vMAJOR.MINOR.PATCH tag that matches the packaged app version, for example v1.2.0. Always upload OrbitDesk-Setup-x64.exe as a completed release asset with GitHub's SHA-256 digest before publishing. Do not replace binaries in an existing release. Test a failed backup, corrupted download and an upgrade from the preceding version. Keep pre-releases marked as such.

1. Review the changes since the previous tag. Update the version in package.json and the lockfile together. Keep the application ID and profile migration compatible.
2. On Windows x64, run npm ci, npm run build, npm test and npm run test:desktop. Test an upgrade and backup restore with disposable data.
3. Run npm run dist:win. Check the installer and extracted portable app. Disclose the signing status. Exclude development data, logs, backups and keys.
4. Create a draft release tagged vMAJOR.MINOR.PATCH at the reviewed commit. Attach OrbitDesk-Setup-x64.exe, OrbitDesk-Portable-x64.zip, OrbitDesk-Walkthrough.mp4 and SHA256SUMS.txt. Generate SHA-256 hashes from the final binaries. Keep these asset names stable for README links.
5. Include highlights, upgrade notes and known limitations. Verify assets and publish as latest only for a stable version. Check public download links after publishing.
