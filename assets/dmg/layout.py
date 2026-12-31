# dmgbuild settings for assets/dmg/DS_Store, the DMG window's Finder layout (docs/design/components/DmgWindow.md).
# Used by hand only, when the layout changes (docs/engineering/dev-workflow.md, Packaging). `npm run package` never runs it.
#   dmgbuild -s assets/dmg/layout.py -D app=<any Lokkit.app> Lokkit <out>.dmg
# The volume name and the picture's name are part of the layout file: scripts/package.ts uses the same ones.

files = [defines["app"]]  # noqa: F821, dmgbuild defines it
symlinks = {"Applications": "/Applications"}
background = "assets/dmg/background.tiff"  # dmgbuild copies it to /.background.tiff

window_rect = ((200, 120), (640, 428))
default_view = "icon-view"
show_toolbar = False
show_sidebar = False
show_status_bar = False
show_pathbar = False
show_tab_view = False

icon_size = 128
text_size = 13
label_pos = "bottom"
arrange_by = None
icon_locations = {"Lokkit.app": (160, 200), "Applications": (480, 200)}
