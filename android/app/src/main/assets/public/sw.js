/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "registerSW.js",
    "revision": "1872c500de691dce40960bb85481de07"
  }, {
    "url": "index.html",
    "revision": "6248056624f4fc40d74e5b7efc3ea7d8"
  }, {
    "url": "icon.svg",
    "revision": "14248c5b7ddf2f90051fee246f5603e3"
  }, {
    "url": "demo/poster-upcoming-sample.svg",
    "revision": "bd25e1fd08dc5faacd3ffb82fed91cda"
  }, {
    "url": "demo/poster-movie-sample.svg",
    "revision": "621d5e021a899ce39f3ad3df56eb8caa"
  }, {
    "url": "demo/poster-drama-sample.svg",
    "revision": "eb80fa920e86c7dcc8efe513f6410184"
  }, {
    "url": "demo/channel-sample.svg",
    "revision": "f23133d32df4ae27ae5e777982ae824f"
  }, {
    "url": "demo/backdrop-sample.svg",
    "revision": "494b41e934d808cd3d6a05c87bc4f751"
  }, {
    "url": "assets/index-an5r-RU1.js",
    "revision": null
  }, {
    "url": "assets/index-CaEBrCB9.css",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "1a95014d8d7706909ccd0d3042f7ab18"
  }, {
    "url": "icon.svg",
    "revision": "14248c5b7ddf2f90051fee246f5603e3"
  }, {
    "url": "pwa-192x192.png",
    "revision": "79940f3d2142b37de9c8b9039ddbded8"
  }, {
    "url": "pwa-512x512.png",
    "revision": "e515267124f24ab851cfbafbf42d2948"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "31a5f2d2925736d9322d3f7831d5068f"
  }, {
    "url": "manifest.webmanifest",
    "revision": "b1d6693d62f40e017568b1416be879e8"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/downloads\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
