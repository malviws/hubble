// sample_data.js: invented people and companies for the sample page and the tests.
// The .example domains can't be registered, and the phone numbers come from the
// range that German regulators keep free for films.

const owners = [
  { id: '501', firstName: 'Mara', lastName: 'Lindqvist', email: 'mara@tallyboard.example' },
  { id: '502', firstName: 'Theo', lastName: 'Brandt', email: 'theo@tallyboard.example' },
];
const stages = { s1: 'First call', s2: 'Proposal sent', s3: 'Won', s4: 'Lost' };

const companies = [
  { id: 9001, properties: { name: 'Northharbor Foods', domain: 'northharbor.example', website: 'https://www.northharbor.example', linkedin_company_page: 'https://www.linkedin.com/company/northharbor-foods-sample', hubspot_owner_id: '501' } },
  { id: 9002, properties: { name: 'Alder & Finch Logistics', domain: 'alderfinch.example', hubspot_owner_id: '502' } },
  { id: 9003, properties: { name: 'Brightkettle Tea GmbH', domain: 'brightkettle.example', hubspot_owner_id: '501' } },
];
const contacts = [
  { id: 7001, properties: { firstname: 'Nora', lastname: 'Keller', email: 'nora.keller@northharbor.example', jobtitle: 'Head of Operations', phone: '+49 30 23125 017', hs_linkedin_url: 'https://www.linkedin.com/in/nora-keller-sample', hubspot_owner_id: '501' } },
  { id: 7002, properties: { firstname: 'Robert', lastname: 'Schoenwald', email: 'r.schoenwald@alderfinch.example', jobtitle: 'Warehouse Manager', hubspot_owner_id: '502' } },
];
const links = [[7001, 9001], [7002, 9002]];
const deals = [
  { id: 8001, company: 9001, properties: { dealname: 'Planning for three sites', amount: '48000', deal_currency_code: 'EUR', dealstage: 's2', hs_is_closed: 'false', hs_is_closed_won: 'false' } },
  { id: 8002, company: 9001, properties: { dealname: 'Pilot in Rostock', amount: '9000', deal_currency_code: 'EUR', dealstage: 's3', hs_is_closed: 'true', hs_is_closed_won: 'true' } },
];

// What Apollo and Lusha would know.
const people = [
  { first: 'Ines', last: 'Carvalho', title: 'Supply Chain Manager', company: 'Alder & Finch Logistics', domain: 'alderfinch.example',
    apollo: { email: 'ines.carvalho@alderfinch.example', personal: ['ines.private@mail.example'] }, lusha: { emails: ['ines.carvalho@alderfinch.example'], phones: ['+49 30 23125 042'] } },
  { first: 'Tomas', last: 'Vrba', title: 'Managing Director', company: 'Quillstone Dairy', domain: 'quillstone.example',
    apollo: { email: 'tomas.vrba@quillstone.example' }, lusha: { emails: [], phones: ['+49 30 23125 088'] } },
];
const icpDescription = 'We sell production planning software to food and drink makers in Europe with 50 to 1,000 employees. Companies with several production sites fit best. Agencies, shops and restaurants are never customers.';
const fits = {
  'Northharbor Foods': { verdict: 'ICP', reason: 'Makes frozen fish at three sites in northern Germany with about 420 employees.' },
  'Alder & Finch Logistics': { verdict: 'Review', reason: 'Stores and moves chilled food, but the page mentions no production of its own.' },
  'Quillstone Dairy': { verdict: 'ICP', reason: 'Cheese maker with two dairies and about 160 employees.' },
  'Lumen & Larch Studio': { verdict: 'Non-ICP', reason: 'A design agency. Your description rules agencies out.' },
};

// The pages the sample site shows, in the shape scrape.js returns.
const li = 'https://www.linkedin.com/';
const profiles = [
  { id: 'nora-keller', tab: 'Already in HubSpot', about: 'Runs three plants and the people who keep them moving. Before that, twelve years in fish processing.', since: 'since 2021',
    page: { kind: 'person', fullName: 'Nora Keller', firstName: 'Nora', lastName: 'Keller', jobTitle: 'Head of Operations', companyName: 'Northharbor Foods', personLinkedinUrl: li + 'in/nora-keller-sample', companyLinkedinUrl: li + 'company/northharbor-foods-sample', tagline: 'Frozen fish from three sites on the Baltic coast' } },
  { id: 'ines-carvalho', tab: 'New person', about: 'Gets chilled food from the plant to the shelf without a gap in the cold chain.', since: 'since 2024',
    page: { kind: 'person', fullName: 'Ines Carvalho', firstName: 'Ines', lastName: 'Carvalho', jobTitle: 'Supply Chain Manager', companyName: 'Alder & Finch Logistics', personLinkedinUrl: li + 'in/ines-carvalho-sample', companyLinkedinUrl: li + 'company/alder-finch-sample' } },
  { id: 'bob-schoenwald', tab: 'Same person?', about: 'Warehouses, forklifts and short meetings.', since: 'since 2019',
    page: { kind: 'person', fullName: 'Bob Schönwald', firstName: 'Bob', lastName: 'Schönwald', jobTitle: 'Head of Warehousing', companyName: 'Alder & Finch Logistics', personLinkedinUrl: li + 'in/bob-schoenwald-sample', companyLinkedinUrl: li + 'company/alder-finch-sample' } },
  { id: 'tomas-vrba', tab: 'New person and company', about: 'Third generation in the cheese business. Two dairies, one recipe book.', since: 'since 2016',
    page: { kind: 'person', fullName: 'Tomas Vrba', firstName: 'Tomas', lastName: 'Vrba', jobTitle: 'Managing Director', companyName: 'Quillstone Dairy', personLinkedinUrl: li + 'in/tomas-vrba-sample', companyLinkedinUrl: li + 'company/quillstone-dairy-sample' } },
  { id: 'lumen-larch', tab: 'Not a fit', about: 'We design packaging, shops and websites for food brands. Eleven people, two dogs.', since: '',
    page: { kind: 'company', name: 'Lumen & Larch Studio', companyName: 'Lumen & Larch Studio', companyDomain: 'lumenlarch.example', website: 'https://lumenlarch.example', industry: 'Design services', tagline: 'Packaging and shops for food brands', companyLinkedinUrl: li + 'company/lumen-larch-sample', description: 'We design packaging, shops and websites for food brands. Eleven people, two dogs.' } },
];

const world = { owners, stages, companies, contacts, links, deals, people, fits };
export { world, profiles, icpDescription };
