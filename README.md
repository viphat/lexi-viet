# LexiViet

LexiViet is a Chrome extension for saving English vocabulary from reading contexts.

## Prerequisites

- Node.js LTS
- Google Chrome

## Setup and development

Install dependencies:

```bash
npm install
```

Start the development build:

```bash
npm run dev
```

In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the generated `.output/chrome-mv3` directory.

Run the test suite:

```bash
npm run test:run
```

Type-check the project:

```bash
npm run typecheck
```

Create a production build:

```bash
npm run build
```

## Phase 1 scope

Phase 1 establishes a Chrome Manifest V3 extension foundation for capturing selected words and sentences, storing entries locally, and presenting the initial popup and dashboard experiences. It uses only the permissions needed for active-tab capture, context menus, scripting, and local storage. Network access and additional permissions are out of scope.
