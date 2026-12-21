import SwiftUI

/// "Add a paper": a page with the plus in its middle (SF Symbols only has it in the corner).
struct AddPaperIcon: View {
    var body: some View {
        Image(systemName: "doc")
            .overlay {
                Image(systemName: "plus")
                    .font(.system(size: 5.5, weight: .bold))
                    .offset(y: 2.25)   // the middle of the page below its folded corner
            }
    }
}
