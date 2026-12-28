// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_APP_SCOPE_H_
#define COMPONENTS_DOMICILE_BROWSER_APP_SCOPE_H_

class GURL;

namespace domicile {

// Whether `url` belongs to the web app that starts at `start`: the same origin,
// and under the folder of its start address. That is a web app's scope when its
// manifest names none, and the desk reads no manifest.
bool InAppScope(const GURL& start, const GURL& url);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_APP_SCOPE_H_
