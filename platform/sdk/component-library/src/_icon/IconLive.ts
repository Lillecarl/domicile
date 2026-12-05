import { createContext, use } from "react";

/**
 * Whether an icon's parts draw the groups their hover motions play in. Off
 * until the control is pointed at; see `IconFrame`.
 */
const LiveContext = createContext(true);

export const IconLive = LiveContext.Provider;
export const useIconLive = () => use(LiveContext);
