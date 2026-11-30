import SwiftUI

/// A browser window for signing in to the user's institution. The session is stored in the app's
/// web data store and reused for PDF downloads. The app never sees or stores the password.
struct SignInView: View {
    @Environment(Library.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var store = WebViewStore()

    private let institutionURL = URL(string: "https://wayf.springernature.com/?redirect_uri=https%3A%2F%2Fwww.nature.com%2Fnature")!
    private var proxyURL: URL? {
        library.settings.proxyPrefix.trimmingCharacters(in: .whitespaces).isEmpty
            ? nil : library.settings.proxied(URL(string: "https://www.nature.com/nature")!)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Sign in with your school").font(.headline)
                    Text("Use your school's normal login page. Weekly Papers keeps the session, not your password.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Button("Find my institution") { store.load(institutionURL) }
                if let proxyURL {
                    Button("Library proxy") { store.load(proxyURL) }
                }
                Button("Done") {
                    library.clearSignInFlags()
                    library.startAutoDownloads()
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
            }
            .padding(12)
            Divider()
            WebViewContainer(store: store)
        }
        .onAppear { store.load(proxyURL ?? institutionURL) }
    }
}
