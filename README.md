<p align="center">
  <img src="docs/logo.png" width="104" height="104" alt="X Media Tab Restore logo">
</p>
<h1 align="center">X Media Tab Restore</h1>

Browse photos, videos, GIFs and livestreams together in one gallery on X profiles. This Chrome extension brings back the classic **Media** tab alongside the separate Photos and Videos tabs.

[Download X Media Tab Restore v1.0.10](https://github.com/SkullRunnerGR/x-media-tab-restore/raw/refs/heads/main/x-media-restore-v1.0.10.zip)

## Screenshots

| All media in one gallery | Livestream preview |
| :---: | :---: |
| [![Gallery with filters for photos, videos, GIFs and livestreams](docs/gallery.png)](docs/gallery.png) | [![Livestream preview with Watch live and Open post controls](docs/viewer.png)](docs/viewer.png) |

Captured in Chrome with a demo profile and AI-generated sample images.

## Install in Chrome

1. Download the ZIP above and extract it to a folder you can keep.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted **x-media-restore** folder containing `manifest.json`.
4. Refresh X, open a profile and select **Media**. You can also go directly to `x.com/username/media`, replacing `username` with the profile handle.

## How it works

The extension runs on X and Twitter pages, including their mobile domains. It uses your browser's existing X session to request media and scan profile posts for livestreams. The gallery can show sensitive media without a blur.

This is an unofficial extension. Changes to X's website or API can affect which media loads.
