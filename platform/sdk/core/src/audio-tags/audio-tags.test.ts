import { describe, expect, it } from "bun:test";

import { Ok } from "@cprussin/option-result";

import { AudioContainer, audioContainer, audioTags } from "./audio-tags";

const bytes = (...parts: (string | number[])[]): Uint8Array =>
  new Uint8Array(
    parts.flatMap((part) =>
      typeof part === "string" ? [...new TextEncoder().encode(part)] : part,
    ),
  );

const NO_TAGS = {
  album: undefined,
  artist: undefined,
  cover: undefined,
  title: undefined,
};

/** What `file` says, and the reads it took. */
const tagsOf = async (container: AudioContainer, file: Uint8Array) => {
  const offsets: number[] = [];
  const tags = await audioTags(
    container,
    (offset, length) => {
      offsets.push(offset);
      return Promise.resolve(Ok(file.subarray(offset, offset + length)));
    },
    file.length,
  );
  return { offsets, tags };
};

describe("audioTags", () => {
  it.each([
    // A recorder that stopped before it wrote the sizes.
    ["a WAV", AudioContainer.Wav, bytes("RIFF", [0, 0, 0, 0], "WAVEdata")],
    ["a FLAC", AudioContainer.Flac, bytes("fLaC")],
  ])("gives up on %s of silence", async (_, container, head) => {
    const file = new Uint8Array(1024 * 1024);
    file.set(head);

    const { offsets, tags } = await tagsOf(container, file);

    expect(tags).toStrictEqual(Ok(NO_TAGS));
    expect(offsets.length).toBeLessThanOrEqual(2000);
  });

  it("reads nothing past an MP4 box that runs to the file's end", async () => {
    const { offsets, tags } = await tagsOf(
      AudioContainer.Mp4,
      bytes([0, 0, 0, 12], "ftypM4A ", [0, 0, 0, 0], "mdat", [1, 2, 3, 4]),
    );

    expect(tags).toStrictEqual(Ok(NO_TAGS));
    expect(offsets).toStrictEqual([0, 12]);
  });

  it("reads the ID3v1 tag at the end of an MP3 with no other", async () => {
    const field = (said: string) => bytes(said.padEnd(30, "\0"));
    const song = bytes([0xff, 0xfb, 0x90, 0x00], Array(200).fill(0));
    const tag = [
      ...bytes("TAG"),
      ...field("Song"),
      // Some pad with spaces.
      ...bytes("Band".padEnd(30)),
      ...field(""),
      ...Array(35).fill(0),
    ];

    const { tags } = await tagsOf(AudioContainer.Mpeg, bytes([...song], tag));
    expect(tags).toStrictEqual(
      Ok({ ...NO_TAGS, artist: "Band", title: "Song" }),
    );
    expect((await tagsOf(AudioContainer.Mpeg, song)).tags).toStrictEqual(
      Ok(NO_TAGS),
    );
  });

  it("reads a picture whose type runs on", async () => {
    const mime = Array.from({ length: 500_000 }, () => 0x61);
    const size = [0, 0x07, 0xa1, 0x20];
    const picture = [[0, 0, 0, 3], size, mime, Array(24).fill(0)].flat();
    const { tags } = await tagsOf(
      AudioContainer.Flac,
      bytes("fLaC", [
        0x86,
        ...[16, 8, 0].map((shift) => (picture.length >> shift) & 0xff),
        ...picture,
      ]),
    );

    expect(tags.match({ Err: () => "", Ok: ({ cover }) => cover })).toContain(
      "data:aaa",
    );
  });
});

describe("audioContainer", () => {
  it("knows each container by its first bytes", () => {
    expect(
      [
        bytes("ID3", [4, 0, 0, 0, 0, 0, 0]),
        bytes([0xff, 0xfb, 0x90, 0x00]),
        bytes("fLaC", [0, 0, 0, 34]),
        bytes("OggS", [0, 2]),
        bytes([0, 0, 0, 32], "ftypM4A "),
        bytes("RIFF", [0, 0, 0, 0], "WAVE"),
        bytes("FORM", [0, 0, 0, 0], "AIFF"),
        bytes("FORM", [0, 0, 0, 0], "AIFC"),
      ].map(audioContainer),
    ).toStrictEqual([
      AudioContainer.Id3v2,
      AudioContainer.Mpeg,
      AudioContainer.Flac,
      AudioContainer.Ogg,
      AudioContainer.Mp4,
      AudioContainer.Wav,
      AudioContainer.Aiff,
      AudioContainer.Aiff,
    ]);
  });

  it("knows text that starts like a container is not one", () => {
    expect(
      [
        bytes("ID3 is a tag format\n"),
        bytes("fLaC is a word\n"),
        bytes("OggS!"),
        bytes("RIFF raff WAVE"),
        bytes("in Music/notes.mp3\n"),
        bytes(""),
      ].map(audioContainer),
    ).toStrictEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});
