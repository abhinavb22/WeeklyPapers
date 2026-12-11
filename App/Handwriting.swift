import Foundation

/// Handwritten drawings in notes (made on iPad with the Pencil). Each is two files in Notes/attachments/:
/// "Handwriting <date>.png", the picture the note embeds (so the Mac and Obsidian show it), and
/// "Handwriting <date>.drawing", the PencilKit strokes so it stays editable on the iPad.
enum Handwriting {
    static let prefix = "Handwriting "

    /// The editable strokes saved next to a handwriting picture.
    static func drawingFile(forPicture picture: URL) -> URL {
        picture.deletingPathExtension().appendingPathExtension("drawing")
    }
}
