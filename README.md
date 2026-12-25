# Hubble

Hubble is a browser extension for people who sell. When you open a person or a company on LinkedIn, it tells you whether they are already in your HubSpot. If they aren't, you can add them from the same panel. Hubble looks for duplicates first and asks you if it finds someone similar.

You may read the code and try the sample page. To use Hubble with your own HubSpot you need a licence: write to shabbirmalviwala@gmail.com.

![A LinkedIn profile with the Hubble panel at the bottom left. The panel says that Nora Keller and her company Northharbor Foods are both in HubSpot. It shows their owner, the fit check, two deals and her contact details.](docs/hubble.webp)

<sub>The people and companies in this picture are invented, and the LinkedIn page is recreated.</sub>

- **Who is this?** Hubble compares the LinkedIn address and similar names ("Bob Schönwald" and "Robert Schoenwald"), and shows the owner and the company's deals, open ones first.
- **Checks for duplicates.** Before it creates anything, it searches by email, second email, LinkedIn address, website and name. If it finds someone similar, it asks you.
- **Email and phone.** Finds a work email with your own Apollo or Lusha account, and a phone number with Lusha. Numbers that Lusha marks as "do not call" are left out. Optional.
- **Fit check.** On a company's page, Claude compares the company with your description of a good customer and gives its reason in one sentence. On a person's profile it knows only the company's name and website. Optional.
- **Messages.** Copies the open LinkedIn conversation to the contact's timeline in HubSpot when you press the button. If several other people have written in a conversation, it is left alone. Optional and off by default.

You bring your own keys. They are stored in your browser, and there is no Hubble server.

## Try it first

Download this repository, run `npm run demo` in its folder and open the address it prints. You get a page with invented people and companies, where you can use the real panel. It needs [Node.js](https://nodejs.org) 22 or newer, no keys and no account.

Without Node.js, load the extension as described below and click **Try it with sample data first**.

## Install it

1. On the GitHub page choose **Code**, then **Download ZIP**, and unpack it where it can stay. The browser loads Hubble from there.
2. In Chrome or Edge, version 140 or newer, open `chrome://extensions` and switch on **Developer mode**.
3. Choose **Load unpacked** and pick the folder `extension` inside the unpacked folder. Hubble's settings page opens.
4. In HubSpot, open **Development > Keys > Service keys** and create a key with these scopes:

   `crm.objects.contacts.read`, `crm.objects.contacts.write`, `crm.objects.companies.read`, `crm.objects.companies.write`, `crm.objects.owners.read`, `crm.objects.deals.read`

   This takes a super admin or someone with access to developer tools. A key from an existing private app works too.
5. Paste the key into Hubble's settings, press **Agree and connect** and choose who new records belong to.

Copying LinkedIn messages needs more rights in HubSpot. If one is missing, Hubble tells you its name.

## Where your data goes

| What | Where it goes | When |
|---|---|---|
| Name, company, website and LinkedIn address on the open page | your HubSpot | when you open a LinkedIn person or company |
| The same, to find an email address and, with Lusha, a phone number | Apollo and Lusha | when you press **Find email and phone** or add someone to HubSpot, if you saved their keys. Also without a button, as soon as you open the profile of someone who isn't in HubSpot yet, if you switched on **Look people up as soon as I open their profile** |
| Company name, website, industry, tagline and public description, with your customer description. On a person's profile only the company's name and website, with your description | Claude (Anthropic) | when you open a page, if you switched the fit check on |
| An open LinkedIn conversation | your HubSpot | when you press the button and confirm the contact |

Hubble reads nothing on LinkedIn until you have connected your HubSpot. Your keys are kept in the browser's own storage, and each one is sent only to the service it belongs to. The part of Hubble that runs on LinkedIn can't read them. [PRIVACY.md](PRIVACY.md) has the details.

## Before you use it on LinkedIn

LinkedIn's user agreement does not allow browser extensions that read its pages or change how they look, and LinkedIn can restrict accounts that use them. Whether to use Hubble there is your decision.

Hubble was last checked against LinkedIn's own pages on 23 December 2026, in English. LinkedIn changes them without notice.

## For developers

No build step and no packages to install.

```
npm test        runs the tests
npm run demo    starts the sample page and prints its address
npm run zip     packs it twice: for the Chrome Web Store and to hand to someone
```

| Folder | What is in it |
|---|---|
| `extension/src/core` | the logic: matching, HubSpot, lookups, fit check |
| `extension/src/background` | holds the keys and answers the panel |
| `extension/src/content` | reads the LinkedIn page and draws the panel |
| `extension/src/settings`, `popup` | the settings page and the toolbar window |
| `extension/src/demo` | the sample page and the made-up services behind it |

If Hubble stops recognising a page, LinkedIn has probably changed it. The places to look are in `extension/src/content/scrape.js`, for conversations in `messaging.js` beside it.

## Licence

You may read the code and try the sample page. To use Hubble with your own HubSpot you need a licence: write to shabbirmalviwala@gmail.com. The exact terms are in [LICENSE](LICENSE).

Made by Shabbir Malviwala, https://www.bearlyberliner.com/hubble
