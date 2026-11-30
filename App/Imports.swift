import Foundation

/// Imports: search PubMed, bioRxiv and arXiv by title, author, journal, DOI or PMID, and add results to Collections
/// (duplicates are recognised by PMID or DOI; see SavedLabels.swift).
extension Library {
    /// Searches PubMed, bioRxiv (via Europe PMC) and arXiv at the same time. A PMID only searches PubMed
    /// (preprints have none); a journal other than bioRxiv / arXiv skips that preprint server.
    func searchImports(title: String, author: String, journal: String, pmid: String, doi: String) async {
        importSearching = true
        importError = nil
        defer { importSearching = false; importSearched = true }
        let client = PubMedClient()
        let hasPMID = pmid.contains(where: \.isNumber)
        async let pubmed: Result<[Paper], Error> = { do { return .success(try await client.searchFields(title: title, author: author, journal: journal, pmid: pmid, doi: doi)) } catch { return .failure(error) } }()
        async let preprints: Result<[Paper], Error> = {
            guard !hasPMID else { return .success([]) }
            do { return .success(try await client.searchBioRxivFields(title: title, author: author, journal: journal, doi: doi)) } catch { return .failure(error) }
        }()
        async let arxiv: Result<[Paper], Error> = {
            guard !hasPMID else { return .success([]) }
            do { return .success(try await ArXivClient().search(title: title, author: author, journal: journal, doi: doi)) } catch { return .failure(error) }
        }()
        var problems: [String] = []
        switch await pubmed {
        case .success(let list): importResults = list
        case .failure(let e): importResults = []; problems.append("PubMed search failed: \(e.localizedDescription)")
        }
        switch await preprints {
        case .success(let list): importPreprints = list
        case .failure(let e): importPreprints = []; problems.append("bioRxiv search failed: \(e.localizedDescription)")
        }
        switch await arxiv {
        case .success(let list): importArxiv = list
        case .failure(let e): importArxiv = []; problems.append("arXiv search failed: \(e.localizedDescription)")
        }
        importError = problems.isEmpty ? nil : problems.joined(separator: " ") + " Try again in a moment."
    }

    func clearImports() {
        importResults = []
        importPreprints = []
        importArxiv = []
        importError = nil
        importSearched = false
    }
}
