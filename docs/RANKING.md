# How OpenBook ranks posts

## Controls

Home ranks friends and public posts together. Registration asks members to select interests, and members without saved topics are prompted on opening the app. **Settings → Interests** lets them adjust their topics or reset learning. **Why this post?** explains the ranking and offers private **Show more like this** and **Show less like this** actions. Less lowers the post and similar recommendations. Blocking excludes a person. The API still supports chronological ordering and friends-only filtering.

## Selection and ranking

1. Apply the same visibility rules as direct post reads before ranking. These check account state, the audience, circle membership, blocks, deletion and access to any original. Home includes the viewer's posts and accepted collaborations. Friends, followed creators and public recommendations are enabled by default. [Feed Control](SPACES.md) can adjust these sources on ranked Home. Friends only excludes self and nonfriends. The public-only API requires a public post. Ranking never expands those pools.
2. Load a chronological window of 60 eligible posts. Build an interest profile from up to 80 recent actions per type in the last 120 days. The sources are the viewer’s reactions, saves, comments, shares and explicit feedback on visible posts by others. This uses which posts received an action. It does not analyze comment bodies, messages, searches or image pixels.
3. Extract English and Bengali topic matches and up to 48 distinct terms including hashtags from captions and shared originals. A photo flag distinguishes image and text posts. Repeated words, comments and reactions have limited influence. Ordinary signals halve in weight every 21 days, explicit feedback every 60. Direct feedback overrides inferred signals for the same post. Removing a reaction or save removes that source on the next ranking pass.
4. Combine topic affinity, term overlap, creator and format affinity, freshness, explicit picks and engagement from distinct eligible participants. Home and Friends weight creator affinity more heavily. The public-only API puts more weight on topical relevance. Scores saturate so high counts cannot grow without bound. Very recent posts by the viewer get priority on Home. A post that trained the profile receives a repeat penalty and no positive word-overlap bonus from itself.
5. Reorder to reduce adjacent repetitions of creators, topics, similar word sets and reshares. The public-only API reserves every seventh position in each ten for an eligible unfamiliar post when one scores well enough. New members start with freshness, connections, conversation and variety, or can seed their own interests immediately.

## Pagination and privacy

The API returns ten posts per page. A signed, viewer- and feed-specific cursor carries remaining IDs, reason codes and a time boundary. Subsequent pages recheck visibility and fill gaps from older windows. New activity changes a refreshed ranking, while continuing an existing cursor preserves the remaining order. Profile feeds, saved posts, individual items, photo galleries and Latest use chronological pagination.

Reset learning clears selected topics and direct feedback and excludes earlier actions from future learning. It does not delete the underlying posts or interactions. No separate training service, external AI, tracking pixels or per-view history is required. Interest detection is heuristic. Captionless images supply format and creator information only. The window size limits the reach of older posts in very busy feeds.

## Verification

Run migrations with Alembic and use the disposable database instructions in the README. Run `python -m pytest tests/test_ranking.py` from the backend and `npm test` from the frontend. The ranking tests cover different viewers, cross-language matching, reset, access revocation, feedback, author variety and pagination across windows. Weights are initial engineering choices and have not been optimized against production engagement.
## Viewing signals and feed choice

A visible post must occupy at least 45% of its card or 65% of the viewport. Time stops while the document is hidden. A one-to-two second glance contributes a weak negative signal. Fifteen seconds adds a capped positive signal. Swiping through multiple carousel positions carries more weight. The server retains the longest observed view up to 60 seconds and up to ten positions per viewer and post. Repeated refreshes do not accumulate more seconds. Replies, longer comments and comments liked by others contribute more than short comments. These are heuristics, never a measure of intent. Explicit more or less feedback takes precedence. Members can turn off and delete viewing signals under Privacy.

Ranked windows suppress repeated shares of the same source and normalized long text duplicates, with an exception for the member's own posts. This does not detect visually similar images across uploads or deduplicate across different windows. Feed Control also exposes chronological order, independent of ranking. The underlying post audience and block checks still apply. See [the member guide](NEXT.md).
