<p align="center">
  <img src="docs/logo.png" width="104" height="104" alt="X Media Tab Restore logo">
</p>
<h1 align="center">X Media Tab Restore</h1>

Browse photos, videos, GIFs and livestreams together in one gallery on X profiles. This Chrome extension brings back the classic **Media** tab alongside the separate Photos and Videos tabs. Download photos, videos and GIFs individually or in batches with filenames based on the creator, date and media number.

[Download X Media Tab Restore v1.4.0](x-media-tab-restore-v1.4.0.zip)

## Gallery controls

Choose a media tab to filter the grid. The blue underline marks the active filter, and the numbers show how many loaded posts match. **Select** opens batch controls. The **•••** menu contains **X’s view** and **Debug report**.

## View photos and videos

Turn on **X photo viewer** to open gallery photos directly in X’s native photo popup in the current tab. Use Back to return to your place in the gallery. If X does not open its popup, the extension displays the same photo in its viewer. Leave it off to browse with the extension’s viewer. The expand icon (**View photo on X**) opens the selected photo, including the second or later image in a post. The external link icon (**Open post**) takes you to the conversation.

The extension starts at 25% volume and shares your volume and mute choices across X tabs, including the feed and gallery. Chrome stores these two settings locally in your browser profile and restores them after restart. GIFs stay silent. Click a caption mention to visit that profile. **Like** and **Bookmark** act on the displayed post using your X session. Click **Liked** or **Saved** to undo. If X does not expose or confirm an action, check the post on X.

The gallery uses posts already loaded by X and fetches more as you scroll near the end. Use **Load more** when there are too few results to scroll. A page may contain no matches for a filter. If a request fails, **Retry** keeps the posts and your scroll position. If X signals a rate limit, wait until the displayed time before requesting another page.

## Original posts only

Turn on **Original posts only** below the media filters to hide replies (including thread replies), reposts, quote posts and media credited to other accounts. Posts without a verifiable author are hidden too. The filter relies on the information X provides and cannot detect an uncredited reupload.

The switch starts off. Your browser remembers your choice across profiles on the same site. Switching it clears the current selection and updates the gallery, viewer and download counts.

[See the filter in the gallery](docs/originals.png)

## Download media

- **From a post** — Click the download arrow beside Share in For You, Following, profiles, search results or threads to save all available files in that post. Hover over the arrow to see the file count for multi-file posts. **Find video download** checks for a direct MP4 on click if X displayed the player without a file URL.
- **One file** — Open a post, move to the photo, video or GIF you want, and click **Download**.
- **Several files** — Click **Select**, choose posts or **Select all**, then click **Download (N)**. The number counts files. **Select all** covers the posts currently loaded. Scroll first to load more.
- **One media type** — Choose a filter before selecting posts. For example, **Videos** skips photos in mixed posts. Changing filters clears the selection.

Files use the creator's handle and the post's UTC date, for example `AtlasDemo-2026-09-10-2.jpg`. A single download uses the file's position in its post. A batch numbers files in gallery order, starting at 1 for each creator and date. Chrome keeps existing files and adds a suffix if a name is taken.

The extension requests original photos and the highest-bitrate MP4 available from X. If an original photo is missing, the extension tries X’s large version. Animated GIFs are saved as MP4s. Livestreams and posts without a direct media file remain viewable but cannot be downloaded. **Queued** means the extension sent a download request to Chrome. Check Chrome's Downloads page for completion.

## Screenshots

| All media in one gallery | Livestream preview |
| :---: | :---: |
| [![Gallery with filters for photos, videos, GIFs and livestreams](docs/gallery.png)](docs/gallery.png) | [![Livestream preview with Watch live and Open post controls](docs/viewer.png)](docs/viewer.png) |

| Batch selection | Single download |
| :---: | :---: |
| [![Four files selected in the gallery](docs/batch.png)](docs/batch.png) | [![Download button in the photo viewer](docs/download.png)](docs/download.png) |

Captured in Chrome with a demo profile and AI-generated sample images.

## Install in Chrome

1. Download the ZIP above and extract it to a folder you can keep.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted **x-media-tab-restore** folder containing `manifest.json`.
4. Refresh X, open a profile and select **Media**. You can also go directly to `x.com/username/media`, replacing `username` with the profile handle.

If upgrading in place, reload the extension and refresh X. If loading a new folder, disable the older copy first. The extension fetches files from `pbs.twimg.com` and `video.twimg.com` and sets names on local download links to avoid competing with IDM.

## How it works

The extension runs on X and Twitter pages, including their mobile domains. It uses your browser's existing X session to request media and scan profile posts for livestreams. The gallery can show sensitive media without a blur.

This is an unofficial extension. Changes to X's website or API can affect which media loads.
