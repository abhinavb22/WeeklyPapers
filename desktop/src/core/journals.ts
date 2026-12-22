// Ported from App/Models.swift: JournalID, JournalField, PubMedCatalog. Ids must stay the same as the Mac's.

/** Whose website a journal's papers are on, which decides how links and PDFs work. */
export type PublisherSite = 'nature' | 'science' | 'cellPress' | 'other'

export type JournalField =
  | 'multidisciplinary' | 'medicine' | 'biology' | 'neuroscience' | 'chemistry' | 'physics' | 'materials'
  | 'earth' | 'climate' | 'ecology' | 'astronomy' | 'computing' | 'mathematics' | 'psychology'

interface JournalSpec {
  name: string
  /** Short name used in saved file names. */
  short: string
  issn: string
  doiPrefix: string
  /** Weekly (or fortnightly) issues; monthly journals look further back for their latest issue. */
  weekly: boolean
  site: PublisherSite
  /** The journal's table-of-contents feed, which labels each item's type. */
  tocFeed?: string
}

const journal = (name: string, short: string, issn: string, doiPrefix: string, weekly: boolean, site: PublisherSite, tocFeed?: string): JournalSpec =>
  ({ name, short, issn, doiPrefix, weekly, site, tocFeed })

const SPECS = {
  nature: journal('Nature', 'Nature', '1476-4687', '10.1038/', true, 'nature'),
  science: journal('Science', 'Science', '1095-9203', '10.1126/', true, 'science', 'https://www.science.org/action/showFeed?type=etoc&feed=rss&jc=science'),
  cell: journal('Cell', 'Cell', '0092-8674', '10.1016/', true, 'cellPress', 'https://www.cell.com/cell/current.rss'),
  nejm: journal('NEJM', 'NEJM', '0028-4793', '10.1056/', true, 'other'),
  lancet: journal('The Lancet', 'Lancet', '0140-6736', '10.1016/', true, 'other'),
  plosbiology: journal('PLOS Biology', 'PLOS Biol', '1545-7885', '10.1371/', false, 'other'),
  jacs: journal('JACS', 'JACS', '0002-7863', '10.1021/', true, 'other'),
  angewandte: journal('Angewandte Chemie', 'Angew Chem', '1433-7851', '10.1002/', true, 'other'),
  prl: journal('Physical Review Letters', 'PRL', '0031-9007', '10.1103/', true, 'other'),
  naturephysics: journal('Nature Physics', 'Nat Phys', '1745-2473', '10.1038/', false, 'nature'),
  naturegeoscience: journal('Nature Geoscience', 'Nat Geosci', '1752-0894', '10.1038/', false, 'nature'),
  aguadvances: journal('AGU Advances', 'AGU Adv', '2576-604X', '10.1029/', false, 'other'),
  natureclimatechange: journal('Nature Climate Change', 'Nat Clim Change', '1758-678X', '10.1038/', false, 'nature'),
  oneearth: journal('One Earth', 'One Earth', '2590-3322', '10.1016/', false, 'cellPress'),
  cacm: journal('Communications of the ACM', 'Commun ACM', '0001-0782', '10.1145/', false, 'other'),
  naturemachineintelligence: journal('Nature Machine Intelligence', 'Nat Mach Intell', '2522-5839', '10.1038/', false, 'nature'),
  naturematerials: journal('Nature Materials', 'Nat Mater', '1476-1122', '10.1038/', false, 'nature'),
  natureenergy: journal('Nature Energy', 'Nat Energy', '2058-7546', '10.1038/', false, 'nature'),
  natureneuroscience: journal('Nature Neuroscience', 'Nat Neurosci', '1097-6256', '10.1038/', false, 'nature'),
  neuron: journal('Neuron', 'Neuron', '0896-6273', '10.1016/', true, 'cellPress'),
  annalsmath: journal('Annals of Mathematics', 'Ann Math', '0003-486X', '10.4007/', false, 'other'),
  noticesams: journal('Notices of the AMS', 'Notices AMS', '0002-9920', '10.1090/', false, 'other'),
  natureastronomy: journal('Nature Astronomy', 'Nat Astron', '2397-3366', '10.1038/', false, 'nature'),
  natureecoevo: journal('Nature Ecology & Evolution', 'Nat Ecol Evol', '2397-334X', '10.1038/', false, 'nature'),
  tree: journal('Trends in Ecology & Evolution', 'Trends Ecol Evol', '0169-5347', '10.1016/', false, 'cellPress'),
  naturehumanbehaviour: journal('Nature Human Behaviour', 'Nat Hum Behav', '2397-3374', '10.1038/', false, 'nature'),
  psychscience: journal('Psychological Science', 'Psychol Sci', '0956-7976', '10.1177/', false, 'other'),
  pnas: journal('PNAS', 'PNAS', '0027-8424', '10.1073/', true, 'other'),
  scienceadvances: journal('Science Advances', 'Sci Adv', '2375-2548', '10.1126/', true, 'science'),
  // Not issue journals: papers found by topic, or added by hand.
  pubmed: journal('PubMed', 'PubMed', '', '', true, 'other'),
  biorxiv: journal('bioRxiv', 'bioRxiv', '', '', true, 'other'),
  medrxiv: journal('medRxiv', 'medRxiv', '', '', true, 'other'),
  arxiv: journal('arXiv', 'arXiv', '', '', true, 'other'),
  manual: journal('Report', 'Report', '', '', true, 'other'),
}

export type JournalID = keyof typeof SPECS
export const JOURNALS: Record<JournalID, JournalSpec> = SPECS

export const JOURNAL_FIELDS: { id: JournalField; title: string; journals: JournalID[] }[] = [
  { id: 'multidisciplinary', title: 'All sciences', journals: ['nature', 'science', 'pnas', 'scienceadvances'] },
  { id: 'medicine', title: 'Medicine', journals: ['nejm', 'lancet'] },
  { id: 'biology', title: 'Biology', journals: ['cell', 'plosbiology'] },
  { id: 'neuroscience', title: 'Neuroscience', journals: ['natureneuroscience', 'neuron'] },
  { id: 'chemistry', title: 'Chemistry', journals: ['jacs', 'angewandte'] },
  { id: 'physics', title: 'Physics', journals: ['prl', 'naturephysics'] },
  { id: 'materials', title: 'Materials & energy', journals: ['naturematerials', 'natureenergy'] },
  { id: 'earth', title: 'Earth sciences', journals: ['naturegeoscience', 'aguadvances'] },
  { id: 'climate', title: 'Climate & environment', journals: ['natureclimatechange', 'oneearth'] },
  { id: 'ecology', title: 'Ecology & evolution', journals: ['natureecoevo', 'tree'] },
  { id: 'astronomy', title: 'Astronomy', journals: ['natureastronomy'] },
  { id: 'computing', title: 'Computer science', journals: ['cacm', 'naturemachineintelligence'] },
  { id: 'mathematics', title: 'Mathematics', journals: ['annalsmath', 'noticesams'] },
  { id: 'psychology', title: 'Psychology & behaviour', journals: ['naturehumanbehaviour', 'psychscience'] },
]

/** The journals whose issues the app can follow, field by field. */
export const ISSUE_JOURNALS: JournalID[] = JOURNAL_FIELDS.flatMap((f) => f.journals)
/** On for new users. */
export const FLAGSHIP: JournalID[] = ['nature', 'science', 'cell']

/** Journals searched on PubMed for topic papers, by NLM abbreviation. All on by default. */
export const PUBMED_GROUPS: { name: string; journals: string[] }[] = [
  { name: 'Nature family', journals: ['Nature', 'Nat Aging', 'Nat Biomed Eng', 'Nat Biotechnol', 'Nat Cancer', 'Nat Cardiovasc Res', 'Nat Cell Biol', 'Nat Chem', 'Nat Chem Biol', 'Nat Commun', 'Nat Genet', 'Nat Immunol', 'Nat Med', 'Nat Metab', 'Nat Methods', 'Nat Microbiol', 'Nat Neurosci', 'Nat Struct Mol Biol', 'Commun Biol', 'Nat Rev Mol Cell Biol', 'Nat Rev Drug Discov', 'Nat Rev Cancer', 'Nat Rev Endocrinol'] },
  { name: 'Science family', journals: ['Science', 'Sci Adv', 'Sci Transl Med', 'Sci Signal', 'Sci Immunol'] },
  { name: 'Cell Press', journals: ['Cell', 'Mol Cell', 'Cell Metab', 'Cell Rep', 'Dev Cell', 'Cancer Cell', 'Immunity', 'Neuron', 'Cell Stem Cell', 'Cell Host Microbe', 'Cell Chem Biol', 'Cell Syst', 'Structure', 'Curr Biol', 'Cell Genom', 'Cell Rep Med', 'Mol Ther', 'Trends Biochem Sci', 'Trends Cell Biol', 'Trends Endocrinol Metab'] },
  { name: 'Lancet family', journals: ['Lancet', 'Lancet Oncol', 'Lancet Neurol', 'Lancet Diabetes Endocrinol', 'Lancet Child Adolesc Health', 'Lancet Infect Dis', 'EBioMedicine'] },
  { name: 'Biochemistry & molecular biology', journals: ['J Biol Chem', 'J Mol Biol', 'Biochemistry', 'Biochem J', 'FEBS J', 'EMBO J', 'EMBO Rep', 'Nucleic Acids Res', 'Genes Dev', 'J Cell Biol', 'Mol Biol Cell', 'PLoS Biol', 'Elife', 'Proc Natl Acad Sci U S A', 'Autophagy', 'Redox Biol'] },
  { name: 'Medicine & pediatrics', journals: ['N Engl J Med', 'JAMA', 'JAMA Pediatr', 'Pediatrics', 'BMJ', 'J Clin Invest', 'JCI Insight'] },
  { name: 'Chemistry', journals: ['J Am Chem Soc', 'Angew Chem Int Ed Engl', 'ACS Chem Biol'] },
]
export const PUBMED_JOURNALS: string[] = PUBMED_GROUPS.flatMap((g) => g.journals)
