# MagnusCI local dashboard

React/Vite dashboard for the localhost interview demo. Use `npm start` at repository root to start the API, worker and dashboard together.

```sh
npm ci
npm run dev       # http://127.0.0.1:5173/ci/
npm run build     # local dashboard bundle served by the API at /ci/
npm run preview   # local preview with API/socket/static-output proxies
npm run lint
```

The development/preview servers bind to loopback and proxy backend requests to `127.0.0.1:5001`. Use Interviewer Demo Access to enter without GitHub credentials. There is no PWA registration, cloud runner, hosted endpoint or object-store integration in this dashboard.

A Vite build is still needed for the single-port local dashboard. Vite may label that command a “production” build in its standard output; it compiles local static assets and does not deploy them anywhere.
