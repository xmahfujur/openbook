import { createContext } from "react";

export type Draft = {
  body: string;
  audience: string;
  review: boolean;
  posted: () => void;
};
export const CreateContext = createContext<{
  story: () => void;
  post?: (draft: Draft) => void;
}>({ story: () => {} });
