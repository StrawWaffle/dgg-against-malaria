# DGG Against Malaria

Charts of destiny.gg chat's fundraiser for the Against Malaria Foundation
(https://www.againstmalaria.com/destiny), which started on 6 July 2023 with
movie nights: every dollar was a raffle ticket for picking the next film.

Live at https://strawwaffle.dev/dgg-against-malaria/.

An Astro page with TypeScript and d3. The data is the fundraiser page's sponsor
list, saved in `src/data/amf.json`.

```sh
npm install
npm run dev     # http://localhost:4321/dgg-against-malaria/
npm run build   # checks types, then builds into dist/
```

To bring in new donations, fetch the list again (it asks AMF for one page of
20 sponsors every 4 seconds), then commit the file:

```sh
python scripts/fetch_amf.py src/data/amf.json
```
