// Instagram DM files, phase B (build-docs/features/instagram-dm-rich-messages.md):
// what a person attached to a DM. attachments = [{ type, url, fileId?, error? }]:
// type as Meta sends it (image, video, audio, file, share, story_mention, ig_reel,
// reel, ephemeral); url = Meta's link (media links expire, so media is copied to
// private storage in the background and fileId points at its ig_files row).
exports.up = (pgm) => {
  pgm.addColumn('ig_events', { attachments: { type: 'jsonb' } });
};

exports.down = (pgm) => {
  pgm.dropColumn('ig_events', 'attachments');
};
