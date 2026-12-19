/** Character names from the most common names by country. */

import "../styles/names.scss";

export { openNameGenerator } from "./NameGeneratorDialog";
export { registerNames, runNameGeneratorCommand } from "./register";
export {
  pickName,
  pickNamePart,
  defaultCountry,
  hasGivenNames,
  hasLocalSpellings,
  hasSurnames,
} from "./generator";
export type { NameGender, NamePart, NamePick, NamePartPick } from "./generator";
