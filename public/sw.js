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
    "url": "pwa-maskable-512x512.png",
    "revision": "7a9097e8be3804d064641a0712021bd2"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5c46dec0c8b10967671ebfc0154ef65d"
  }, {
    "url": "pwa-192x192.png",
    "revision": "401598751b9c742676dcc1035d6a47c5"
  }, {
    "url": "index.html",
    "revision": "d64353811c8da132850a3965e5c59efa"
  }, {
    "url": "icon.svg",
    "revision": "1f44de7ea31a97ff5471bb67fbd7ca19"
  }, {
    "url": "favicon-32x32.png",
    "revision": "1989a15e8efb88a0e3343b73201eed36"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "ebcfd81e2bb8ec8c741067bde202bdbc"
  }, {
    "url": "assets/vendor-supabase-BvbMaHts.js",
    "revision": null
  }, {
    "url": "assets/vendor-react-CJGbLvs-.js",
    "revision": null
  }, {
    "url": "assets/vendor-icons-Ck8suOjd.js",
    "revision": null
  }, {
    "url": "assets/rolldown-runtime-Dl_DZoUm.js",
    "revision": null
  }, {
    "url": "assets/index-DIwQmzCd.css",
    "revision": null
  }, {
    "url": "assets/index-BzA2CXL2.js",
    "revision": null
  }, {
    "url": "assets/SettingsView-sOfMWr0b.js",
    "revision": null
  }, {
    "url": "assets/ResourceListView-COJGtrO_.js",
    "revision": null
  }, {
    "url": "assets/ResourceFormModal-BZdRXbwz.js",
    "revision": null
  }, {
    "url": "assets/ResourceDetailModal-Co9mlkZ4.js",
    "revision": null
  }, {
    "url": "assets/EmailVerificationScreen-lRsALyol.js",
    "revision": null
  }, {
    "url": "assets/CategoriesView-JfDN_URg.js",
    "revision": null
  }, {
    "url": "assets/AttachmentPreviewModal-CZzR2mEz.js",
    "revision": null
  }, {
    "url": "assets/AIDiscoverView-DZyTLMSa.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "ebcfd81e2bb8ec8c741067bde202bdbc"
  }, {
    "url": "favicon-32x32.png",
    "revision": "1989a15e8efb88a0e3343b73201eed36"
  }, {
    "url": "icon.svg",
    "revision": "1f44de7ea31a97ff5471bb67fbd7ca19"
  }, {
    "url": "pwa-192x192.png",
    "revision": "401598751b9c742676dcc1035d6a47c5"
  }, {
    "url": "pwa-512x512.png",
    "revision": "5c46dec0c8b10967671ebfc0154ef65d"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "7a9097e8be3804d064641a0712021bd2"
  }, {
    "url": "manifest.webmanifest",
    "revision": "0888853f799028e9e60924e569f2cdce"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/auth\//]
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
