"use client";
import MediaPicker from "./media-picker";
export default function CharacterMedia({ characterId }: { characterId: string }) {
  return <section className="character-media"><h3>Saved images and videos</h3>
    <MediaPicker kind="image" label="Browse character images" initialCharacterId={characterId} />
    <MediaPicker kind="video" label="Browse character videos" initialCharacterId={characterId} />
  </section>;
}
