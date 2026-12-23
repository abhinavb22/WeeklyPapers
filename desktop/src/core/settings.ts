import type { CitationFormat } from './citations'
import { DEFAULT_BODY, DEFAULT_SUBJECT } from './email'
import { FLAGSHIP, PUBMED_JOURNALS, type JournalID } from './journals'
import { CONTENT_TYPES, type ContentType, type Field } from './papers'
import type { PeopleRange, Person } from './people'
import type { Schedules } from './schedule'
import type { TopicGroup } from './topics'

/** Names and values are those of App/AppSettings.swift, ready for syncing with a Mac. */
export interface Settings {
  enabledJournals: JournalID[]
  topics: TopicGroup[]
  excludedFields: Field[]
  /** Papers the field filters skip: dimmed at the bottom, or left out. */
  filteredDisplay: 'dim' | 'hide'
  listTypes: ContentType[]
  pubmedEnabled: boolean
  biorxivEnabled: boolean
  medrxivEnabled: boolean
  arxivEnabled: boolean
  pubmedJournalsOff: string[]
  customPubmedJournals: string[]
  /** Followed researchers, in the order added. */
  people: Person[]
  peopleRange: PeopleRange
  peopleChosenJournalsOnly: boolean
  /** People with an ORCID iD: also take the papers on their OpenAlex profile. */
  peopleOpenAlex: boolean
  /** By DOI, or by id for papers without one. */
  typeOverrides: Record<string, ContentType>
  updateSchedules: Schedules
  /** Which PDFs are fetched without asking: open-access ones, or none. */
  downloadLevel: 'openAccess' | 'none'
  downloadSelection: PaperSelection
  /** What "Email" writes, with fields such as {title}. */
  emailSubject: string
  emailBody: string
  /** The Mac's widgets: whose news they show, what topics and people add, how often the paper changes, and its description. */
  widgetJournals: JournalID[]
  widgetSelection: PaperSelection
  rotationMinutes: number
  summarySource: 'nature' | 'ai'
  /** This device's alone: not synced or backed up. */
  appearance: Appearance
  titleFont: TitleFont
  /** The library's, e.g. "https://login.ezproxy.myschool.edu/login?url=". */
  proxyPrefix: string
  /** What the button after a title copies. */
  defaultCitationStyle: CitationFormat
  /** Last chosen when exporting. */
  citationFormat: CitationFormat
}

/** Everything this week, or only some topics and the people followed. */
export interface PaperSelection { allThisWeek: boolean; topicIDs: string[]; people?: boolean }

/** The Swift app's, in its order, then this app's own. */
export type SettingsTab = 'data' | 'filters' | 'downloads' | 'pubmed' | 'people' | 'email' | 'widget' | 'appearance' | 'sync' | 'guide' | 'browser' | 'backup'

/** As Electron's nativeTheme.themeSource has them. */
export type Appearance = 'system' | 'light' | 'dark'

export type TitleFont = 'newYork' | 'charter' | 'iowan' | 'georgia' | 'baskerville'

export const defaultSettings = (): Settings => ({
  enabledJournals: FLAGSHIP,
  topics: [
    { id: newId(), name: 'Mitochondria', keywords: 'mitochondri*, mtDNA, oxidative phosphorylation' },
    { id: newId(), name: 'Copper', keywords: 'copper, cuproptosis' },
  ],
  excludedFields: [],
  filteredDisplay: 'dim',
  listTypes: [...CONTENT_TYPES],
  pubmedEnabled: true, biorxivEnabled: true, medrxivEnabled: true, arxivEnabled: true,
  pubmedJournalsOff: [],
  customPubmedJournals: [],
  people: [], peopleRange: 'everything', peopleChosenJournalsOnly: false, peopleOpenAlex: false,
  typeOverrides: {},
  updateSchedules: {},
  downloadLevel: 'openAccess', downloadSelection: { allThisWeek: true, topicIDs: [] },
  emailSubject: DEFAULT_SUBJECT, emailBody: DEFAULT_BODY,
  widgetJournals: ['nature', 'science'], widgetSelection: { allThisWeek: true, topicIDs: [] }, rotationMinutes: 30, summarySource: 'nature',
  appearance: 'system', titleFont: 'charter',
  proxyPrefix: '',
  defaultCitationStyle: 'nature',
  citationFormat: 'ris',
})

/** Upper case, as Swift writes them. */
export const newId = () => crypto.randomUUID().toUpperCase()

export const activePubMedJournals = (s: Settings) =>
  [...PUBMED_JOURNALS.filter((j) => !s.pubmedJournalsOff.includes(j)), ...s.customPubmedJournals]
