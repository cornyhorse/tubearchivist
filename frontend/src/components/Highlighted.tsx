/** what the server puts around the matching words, see SearchHeadline in searching.py */
const MATCH = /<span class="settings-current">(.*?)<\/span>/gs;

/** a search hit: the server's marks become elements, everything else stays text */
const Highlighted = ({ children }: { children: string }) => (
  <span>
    {/* split with one group: every second piece is a match */}
    {children.split(MATCH).map((piece, index) =>
      index % 2 ? (
        <span key={index} className="settings-current">
          {piece}
        </span>
      ) : (
        piece
      ),
    )}
  </span>
);

export default Highlighted;
