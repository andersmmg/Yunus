import { registerWiki } from "../wiki";
import { registerWrite } from "../write";
import { registerAi } from "../ai";
import { registerConsistency } from "../consistency";
import { registerExtras } from "../extras";
import { registerExporters } from "../exporters";
import { registerMcp } from "../mcp";
import { registerHelp } from "../help";
import { registerFind } from "../editor/find";
import { registerAutocomplete } from "../editor/autocomplete";
import { registerMakePage } from "../editor/makePage";
import { registerSpecialCharacters } from "../editor/specialCharacters";
import { registerInbox } from "../inbox";
import { registerSupport } from "../support";
import { registerMeaning } from "../meaning";
import { registerMedia } from "../media";
import { registerWritingStyles } from "../writingStyles";
import { registerNotes } from "../notes";
import { registerProse } from "../prose";
import { registerCanvas } from "../canvas";
import { registerBrainstorm } from "../brainstorm";
import { registerPlan } from "../plan";
import { registerQuestionnaire } from "../questionnaire";
import { registerNames } from "../names";
import { registerDictionaries } from "../dictionaries";

/** Lets every feature module add its commands. Runs once at startup. */
export function registerModules() {
  registerHelp();
  registerWiki();
  registerWrite();
  registerAi();
  registerConsistency();
  // Before extras, whose window guard marks every file drop as handled. Media has to see
  // one first, to put it in the document on screen.
  registerMedia();
  registerExtras();
  registerExporters();
  registerMcp();
  registerWritingStyles();
  registerFind();
  registerAutocomplete();
  registerMakePage();
  registerSpecialCharacters();
  registerInbox();
  registerSupport();
  registerNotes();
  registerProse();
  registerMeaning();
  registerCanvas();
  registerBrainstorm();
  registerPlan();
  registerQuestionnaire();
  registerNames();
  registerDictionaries();
}
