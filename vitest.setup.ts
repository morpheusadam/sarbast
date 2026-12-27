// jsdom has no scrolling; the router calls window.scrollTo on navigation.
window.scrollTo = () => {};

// Market widgets must never reach the network in tests: every request fails and they show sample data.
globalThis.fetch = () => Promise.reject(new Error("network disabled in tests"));
