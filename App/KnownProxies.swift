import Foundation

/// Library proxy prefixes of major US and Canadian research universities, for the picker in Settings → Downloads.
/// Each was taken from the university library's own documentation and checked to lead to its
/// sign-in page (December 2026). Schools on OpenAthens (go.openathens.net/redirector/…) work the same
/// way; the article URL is percent-encoded after any prefix containing "url=" (see AppSettings.proxied). Choosing one fills in the prefix; the user can still edit it.
struct KnownProxy: Identifiable, Hashable {
    let name: String
    let prefix: String
    var canada = false
    var id: String { name }

    static let all: [KnownProxy] = [
        KnownProxy(name: "Harvard University", prefix: "https://go.openathens.net/redirector/library.harvard.edu?url="),
        KnownProxy(name: "MIT", prefix: "https://libproxy.mit.edu/login?url="),
        KnownProxy(name: "Stanford University", prefix: "https://stanford.idm.oclc.org/login?url="),
        KnownProxy(name: "Yale University", prefix: "https://yale.idm.oclc.org/login?url="),
        KnownProxy(name: "Columbia University", prefix: "https://ezproxy.cul.columbia.edu/login?url="),
        KnownProxy(name: "University of Pennsylvania", prefix: "https://proxy.library.upenn.edu/login?url="),
        KnownProxy(name: "Cornell University", prefix: "https://login.proxy.library.cornell.edu/login?url="),
        KnownProxy(name: "Johns Hopkins University", prefix: "https://proxy1.library.jhu.edu/login?url="),
        KnownProxy(name: "University of Chicago", prefix: "https://proxy.uchicago.edu/login?url="),
        KnownProxy(name: "Duke University", prefix: "https://login.proxy.lib.duke.edu/login?url="),
        KnownProxy(name: "Northwestern University", prefix: "https://turing.library.northwestern.edu/login?url="),
        KnownProxy(name: "Caltech", prefix: "https://go.openathens.net/redirector/caltech.edu?url="),
        KnownProxy(name: "Dartmouth College", prefix: "https://dartmouth.idm.oclc.org/login?url="),
        KnownProxy(name: "Rice University", prefix: "https://login.ezproxy.rice.edu/login?url="),
        KnownProxy(name: "Vanderbilt University", prefix: "https://proxy.library.vanderbilt.edu/login?url="),
        KnownProxy(name: "Washington University in St. Louis", prefix: "https://libproxy.washu.edu/login?url="),
        KnownProxy(name: "Emory University", prefix: "https://proxy.library.emory.edu/login?url="),
        KnownProxy(name: "Carnegie Mellon University", prefix: "https://cmu.idm.oclc.org/login?url="),
        KnownProxy(name: "University of Southern California", prefix: "https://libproxy.usc.edu/login?url="),
        KnownProxy(name: "UC Berkeley", prefix: "https://libproxy.berkeley.edu/login?url="),
        KnownProxy(name: "UC San Francisco", prefix: "https://ucsf.idm.oclc.org/login?url="),
        KnownProxy(name: "University of Michigan", prefix: "https://proxy.lib.umich.edu/login?url="),
        KnownProxy(name: "University of Wisconsin–Madison", prefix: "https://ezproxy.library.wisc.edu/login?url="),
        KnownProxy(name: "University of Washington", prefix: "https://offcampus.lib.washington.edu/login?url="),
        KnownProxy(name: "UNC Chapel Hill", prefix: "https://login.libproxy.lib.unc.edu/login?url="),
        KnownProxy(name: "University of Virginia", prefix: "https://proxy1.library.virginia.edu/login?url="),
        KnownProxy(name: "UT Austin", prefix: "https://login.ezproxy.lib.utexas.edu/login?url="),
        KnownProxy(name: "University of Illinois Urbana-Champaign", prefix: "https://proxy2.library.illinois.edu/login?url="),
        KnownProxy(name: "University of Minnesota", prefix: "https://login.ezproxy.lib.umn.edu/login?url="),
        KnownProxy(name: "Ohio State University", prefix: "https://proxy.lib.ohio-state.edu/login?url="),
        KnownProxy(name: "Penn State", prefix: "https://ezaccess.libraries.psu.edu/login?url="),
        KnownProxy(name: "University of Pittsburgh", prefix: "https://pitt.idm.oclc.org/login?url="),
        KnownProxy(name: "Georgia Tech", prefix: "https://go.openathens.net/redirector/gatech.edu?url="),
        KnownProxy(name: "Purdue University", prefix: "https://go.openathens.net/redirector/purdue.edu?url="),
        KnownProxy(name: "Boston University", prefix: "https://ezproxy.bu.edu/login?url="),
        KnownProxy(name: "CU Boulder", prefix: "https://colorado.idm.oclc.org/login?url="),
        KnownProxy(name: "Rutgers University", prefix: "https://login.proxy.libraries.rutgers.edu/login?url="),
        KnownProxy(name: "Texas A&M University", prefix: "https://proxy.library.tamu.edu/login?url="),
        KnownProxy(name: "University of Arizona", prefix: "https://ezproxy.library.arizona.edu/login?url="),
        KnownProxy(name: "Michigan State University", prefix: "https://go.openathens.net/redirector/msu.edu?url="),
        KnownProxy(name: "Indiana University Bloomington", prefix: "https://proxyiub.uits.iu.edu/login?url="),
        KnownProxy(name: "University of Iowa", prefix: "https://login.proxy.lib.uiowa.edu/login?url="),
        KnownProxy(name: "University of Maryland, College Park", prefix: "https://proxy-um.researchport.umd.edu/login?url="),
        KnownProxy(name: "University of Maryland, Baltimore", prefix: "https://survey.hshsl.umaryland.edu/?url="),
        KnownProxy(name: "University of Utah", prefix: "https://login.ezproxy.lib.utah.edu/login?url="),
        KnownProxy(name: "UMass Chan Medical School", prefix: "https://umassmed.idm.oclc.org/login?qurl="),
        KnownProxy(name: "Virginia Tech", prefix: "https://login.ezproxy.lib.vt.edu/login?qurl="),
        KnownProxy(name: "NC State University", prefix: "https://proxying.lib.ncsu.edu/index.php?url="),
        KnownProxy(name: "UConn", prefix: "https://ezproxy.lib.uconn.edu/login?url="),
        KnownProxy(name: "Stony Brook University", prefix: "https://proxy.library.stonybrook.edu/login?url="),
        KnownProxy(name: "University at Buffalo", prefix: "https://gate.lib.buffalo.edu/login?url="),
        KnownProxy(name: "University of Kansas", prefix: "https://www2.lib.ku.edu/login?URL="),
        KnownProxy(name: "University of Missouri", prefix: "https://proxy.mul.missouri.edu/login?url="),
        KnownProxy(name: "University of Nebraska–Lincoln", prefix: "https://login.libproxy.unl.edu/login?url="),
        KnownProxy(name: "University of Oregon", prefix: "https://uoregon.idm.oclc.org/login?url="),
        KnownProxy(name: "Oregon State University", prefix: "https://oregonstate.idm.oclc.org/login?url="),
        KnownProxy(name: "OHSU", prefix: "https://go.openathens.net/redirector/ohsu.edu?url="),
        KnownProxy(name: "Colorado State University", prefix: "https://ezproxy2.library.colostate.edu/login?url="),
        KnownProxy(name: "University of Kentucky", prefix: "https://go.openathens.net/redirector/uky.edu?url="),
        KnownProxy(name: "University of Tennessee, Knoxville", prefix: "https://utk.idm.oclc.org/login?url="),
        KnownProxy(name: "UAB", prefix: "https://uab.idm.oclc.org/login?url="),
        KnownProxy(name: "LSU", prefix: "https://libezp.lib.lsu.edu/login?url="),
        KnownProxy(name: "University of Georgia", prefix: "https://go.openathens.net/redirector/uga.edu?url="),
        KnownProxy(name: "University of South Carolina", prefix: "https://go.openathens.net/redirector/sc.edu?url="),
        KnownProxy(name: "University of Cincinnati", prefix: "https://uc.idm.oclc.org/login?url="),
        KnownProxy(name: "University of Houston", prefix: "https://ezproxy.lib.uh.edu/login?url="),
        KnownProxy(name: "Texas Tech University", prefix: "https://lib-e2.lib.ttu.edu/login?url="),
        KnownProxy(name: "Washington State University", prefix: "https://go.openathens.net/redirector/libraries.wsu.edu?url="),
        KnownProxy(name: "Wayne State University", prefix: "https://proxy.lib.wayne.edu/login?url="),
        KnownProxy(name: "Temple University", prefix: "https://libproxy.temple.edu/login?url="),
        KnownProxy(name: "University of Illinois Chicago", prefix: "https://proxy.cc.uic.edu/login?url="),
        KnownProxy(name: "UC Santa Barbara", prefix: "https://proxy.library.ucsb.edu/login?url="),
        KnownProxy(name: "UC Santa Cruz", prefix: "https://go.openathens.net/redirector/ucsc.edu?url="),
        KnownProxy(name: "University of Delaware", prefix: "https://go.openathens.net/redirector/udel.edu?url="),
        KnownProxy(name: "Clemson University", prefix: "https://libproxy.clemson.edu/login?url="),
        KnownProxy(name: "Auburn University", prefix: "https://go.openathens.net/redirector/auburn.edu?url="),
        KnownProxy(name: "University of Oklahoma", prefix: "https://login.ezproxy.lib.ou.edu/login?url="),
        KnownProxy(name: "University of New Mexico", prefix: "https://libproxy.unm.edu/login?url="),
        KnownProxy(name: "CU Anschutz", prefix: "https://cuanschutz.idm.oclc.org/login?url="),
        KnownProxy(name: "University of Arkansas", prefix: "https://go.openathens.net/redirector/uark.edu?url="),
        // Canada
        KnownProxy(name: "University of Toronto", prefix: "https://myaccess.library.utoronto.ca/login?url=", canada: true),
        KnownProxy(name: "UBC", prefix: "https://go.openathens.net/redirector/ubc.ca?url=", canada: true),
        KnownProxy(name: "McGill University", prefix: "https://proxy.library.mcgill.ca/login?url=", canada: true),
        KnownProxy(name: "McMaster University", prefix: "http://libaccess.mcmaster.ca/login?url=", canada: true),
        KnownProxy(name: "University of Alberta", prefix: "https://login.ezproxy.library.ualberta.ca/login?url=", canada: true),
        KnownProxy(name: "University of Calgary", prefix: "https://ezproxy.lib.ucalgary.ca/login?url=", canada: true),
        KnownProxy(name: "University of Waterloo", prefix: "https://proxy.lib.uwaterloo.ca/login?url=", canada: true),
        KnownProxy(name: "Western University", prefix: "https://www.lib.uwo.ca/cgi-bin/ezpauthn.cgi?url=", canada: true),
        KnownProxy(name: "Queen's University", prefix: "https://proxy.queensu.ca/login?url=", canada: true),
        KnownProxy(name: "Dalhousie University", prefix: "https://ezproxy.library.dal.ca/login?url=", canada: true),
        KnownProxy(name: "Université Laval", prefix: "https://acces.bibl.ulaval.ca/login?url=", canada: true),
        KnownProxy(name: "University of Manitoba", prefix: "https://uml.idm.oclc.org/login?url=", canada: true),
        KnownProxy(name: "University of Saskatchewan", prefix: "https://cyber.usask.ca/login?url=", canada: true),
        KnownProxy(name: "Simon Fraser University", prefix: "https://proxy.lib.sfu.ca/login?url=", canada: true),
        KnownProxy(name: "University of Victoria", prefix: "https://ezproxy.library.uvic.ca/login?url=", canada: true),
        KnownProxy(name: "York University", prefix: "https://ezproxy.library.yorku.ca/login?url=", canada: true),
        KnownProxy(name: "Concordia University", prefix: "https://lib-ezproxy.concordia.ca/login?url=", canada: true),
        KnownProxy(name: "University of Guelph", prefix: "https://go.openathens.net/redirector/uoguelph.ca?url=", canada: true),
    ].sorted { $0.name < $1.name }

    static var us: [KnownProxy] { all.filter { !$0.canada } }
    static var canadian: [KnownProxy] { all.filter(\.canada) }

    /// The listed university whose prefix this is, if any.
    static func matching(_ prefix: String) -> KnownProxy? {
        let p = prefix.trimmingCharacters(in: .whitespaces)
        return all.first { $0.prefix == p }
    }
}
