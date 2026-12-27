# Marvel watchlist

An unofficial fan page for tracking what to watch, and in what order. Open `index.html`; there is nothing to install.

| Folder | What's inside |
| --- | --- |
| `translations/en`, `translations/pl` | `interface.js`: buttons, messages and Polish titles. `descriptions.js`: descriptions, good-to-know points and plots |
| `data` | `list.js`: the titles in order. `dependencies.js`: what to watch before what. `titles.js`: years and links |
| `css` | `theme.css`: colours, fonts and layout |
| `js` | `app.js`: how the page works |
| `images` | `watchlist-icon.ico` |

After changing a file, raise its `?v=` number in the page so that returning visitors get the new version. For `descriptions.js`, raise `INFO_VERSION` in `js/app.js` and the `?v=` number of `js/app.js`.
