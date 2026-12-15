// Shared between the screens: the main module fills these in at start-up, so one screen can open
// another (a note from a chat, a chat from the map…) without importing it directly.
export const app = {
  openChat: null,      // (chatId | null, { draft, images }) → open a chat (or a new one)
  openNote: null,      // (noteId, { focus }) → open the note editor
  newNote: null,       // ({ title, body, images }) → create a note and open it
  openEntry: null,     // (kind, id) → the detail sheet for a memory / chat / note / seed
  openTopic: null,     // (clusterId) → a topic's page
  showOnMap: null,     // (ids, label) → light entries on the map and go to the Brain tab
  switchTab: null,     // (name)
  openPhoneAI: null,   // () → the API keys for chatting without the PC
  quickCapture: null,  // () → the + sheet
  galaxy: null,        // the map, once it's made
};
