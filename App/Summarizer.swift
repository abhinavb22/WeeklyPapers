import Foundation
import FoundationModels

/// Plain-language summaries from Apple's on-device model (Apple Intelligence).
enum Summarizer {
    static var isAvailable: Bool {
        if case .available = SystemLanguageModel.default.availability { return true }
        return false
    }

    static var unavailableReason: String? {
        switch SystemLanguageModel.default.availability {
        case .available: return nil
        case .unavailable(.appleIntelligenceNotEnabled): return "Turn on Apple Intelligence in System Settings to use AI summaries."
        case .unavailable(.modelNotReady): return "Apple Intelligence is still downloading its model. Try again later."
        case .unavailable(.deviceNotEligible): return "This Mac doesn't support Apple Intelligence."
        case .unavailable: return "Apple Intelligence isn't available right now."
        }
    }

    static func summarize(title: String, text: String) async throws -> String {
        let session = LanguageModelSession(instructions: """
            You summarize scientific papers and science news for a desktop widget. \
            Write one or two plain-language sentences, at most 35 words, saying what was found and why it matters. \
            Use only facts from the text. No preamble, no title, no quotation marks.
            """)
        let clipped = String(text.prefix(3000))
        let response = try await session.respond(to: "Title: \(title)\n\nText: \(clipped)")
        return response.content.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"")))
    }
}
