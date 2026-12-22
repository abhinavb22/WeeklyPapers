// Has macOS redraw a widget. In the app's own process (reload.c), as macOS refuses it from the helper.
import WidgetKit

@_cdecl("reload_widget")
func reloadWidget(_ kind: UnsafePointer<CChar>) {
    if #available(macOS 26, *) { WidgetCenter.shared.reloadTimelines(ofKind: String(cString: kind)) }
}
