import { createContext } from 'react';

/** Suspend read effects while a local data/session replacement is in progress. */
export const ReadPauseContext = createContext(false);
