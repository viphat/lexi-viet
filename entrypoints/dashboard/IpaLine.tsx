import type { ComponentIpa, DictionaryIpa } from '../../src/shared/dictionary';

/**
 * Dictionary data and AI output are both untrusted: every value below is a plain
 * text node and is never reinterpreted as markup, a link, or a URL.
 *
 * `lang="en-fonipa"` is the BCP-47 subtag for IPA in English. It lets the
 * browser pick a font with the glyph coverage IPA needs, and stops a screen
 * reader from pronouncing the transcription as if it were ordinary English.
 *
 * A phrase with no transcription of its own renders one chip per component
 * word, word and value together. The pairing is what keeps the row honest: it
 * reads as several words pronounced individually, which is what it is, rather
 * than as connected speech, which it is not.
 *
 * Component chips carry no region label, unlike headword chips. The region is
 * almost always uniform across a phrase's words, so labelling each one repeats
 * a fact five times without adding any. `lookupIpa` therefore hands over the one
 * transcription to show, and `ComponentIpa.ipa` is a single value rather than a
 * collection this component would have to index into.
 */
export function IpaLine({
  ipa,
  components,
  source,
}: {
  ipa: DictionaryIpa[];
  components: ComponentIpa[];
  source: 'dictionary' | 'ai';
}) {
  if (ipa.length === 0 && components.length === 0) return null;

  return (
    <p className="ipa-line">
      {ipa.map((item, index) => (
        <span className="ipa-chip" key={`${item.label}-${index}`}>
          {item.label !== 'General' && <span className="ipa-label">{item.label}</span>}
          <span className="ipa-value" lang="en-fonipa">{item.value}</span>
        </span>
      ))}
      {components.map((component, index) => (
        <span className="ipa-chip" key={`${component.query}-${index}`}>
          <span className="ipa-word">{component.query}</span>
          <span className="ipa-value" lang="en-fonipa">{component.ipa.value}</span>
        </span>
      ))}
      {source === 'ai' && (
        // A learner memorizing a pronunciation is entitled to know whether it
        // was attested or generated. `role="note"` gives the marker an
        // accessible name; a bare `title` on a `span` is not announced.
        <span
          className="ipa-chip ipa-chip--ai"
          role="note"
          aria-label="Pronunciation from an AI annotation, not the dictionary"
        >
          AI
        </span>
      )}
    </p>
  );
}
