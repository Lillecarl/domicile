// The guard page's worker, which imports a module of the app's own.
import { said } from "./said.js";

postMessage(said);
