"""Content features and feed scoring. No external service or user text logging."""

import math
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from uuid import UUID

# Topic labels are also the stable IDs used by the preference controls.
VOCABULARY = {
    "Technology": "technology tech coding code developer programming python software ai robotics computer linux android iphone gadgets smartphone webdev প্রযুক্তি টেক কোডিং সফটওয়্যার কম্পিউটার প্রোগ্রামিং মোবাইল",
    "Sports": "sports sport cricket football soccer match badminton fifa ipl bpl wickets goal messi ronaldo basketball tennis stadium খেলা খেলাধুলা ক্রিকেট ফুটবল ম্যাচ গোল ব্যাট বল উইকেট",
    "Food": "food foodie recipes recipe dinner lunch breakfast cooking cook restaurant cake bake baking biryani pizza coffee kitchen খাবার রান্না কফি বিরিয়ানি রেসিপি রেস্টুরেন্ট পিঠা",
    "Travel": "travel travelling traveling trip hiking vacation destination mountains beach tourism adventure hotel flight tour tourism ভ্রমণ পর্যটন পাহাড় সমুদ্র সৈকত ট্যুর ভ্রমণের",
    "Photography": "photography photographer landscape lens portrait camera photoshoot sunset macro streetphotography wildlife ফটোগ্রাফি ছবি ক্যামেরা আলোকচিত্র সূর্যাস্ত",
    "Music": "music singing song songs band guitar piano concert singer album melody playlist গান গানের সঙ্গীত সংগীত গিটার কনসার্ট",
    "Movies & TV": "movie movies film cinema series netflix drama anime trailer actor tv entertainment সিনেমা মুভি নাটক চলচ্চিত্র সিরিজ অভিনয়",
    "Gaming": "gaming games gamer game gameplay esports minecraft pubg freefire xbox playstation গেম গেমিং গেমস",
    "Art & design": "art artist design drawing painting illustration sketch creative typography graphic আঁকা শিল্প ডিজাইন চিত্রকলা",
    "Books": "reading books book novel poetry poem literature writer author story বই পড়া গল্প উপন্যাস কবিতা সাহিত্য",
    "Education": "education study learning exam exams university college school scholarship course tutorial student শিক্ষা বিশ্ববিদ্যালয় স্কুল কলেজ পরীক্ষা পড়াশোনা শিক্ষার্থী",
    "Business": "business startup marketing entrepreneur career jobs freelancing commerce ecommerce hiring ব্যবসা চাকরি উদ্যোক্তা মার্কেটিং ফ্রিল্যান্সিং",
    "Science": "science physics biology astronomy research space nasa planet stars chemistry বিজ্ঞান গবেষণা মহাকাশ পদার্থবিজ্ঞান",
    "Nature": "nature animals cats cat dogs dog pets gardening garden trees flowers forest birds river rain প্রকৃতি ফুল বাগান পাখি নদী বৃষ্টি গাছ",
    "Fitness": "fitness workout running gym yoga exercise training cycling marathon ব্যায়াম জিম যোগব্যায়াম দৌড়",
    "Fashion": "fashion style outfit clothing dress makeup beauty shoes skincare designer ফ্যাশন পোশাক সাজ শাড়ি",
}


def normalize(text):
    return unicodedata.normalize("NFC", text.casefold())


LEXICON = {
    normalize(word): topic
    for topic, terms in VOCABULARY.items()
    for word in terms.split()
}
STOP = set(
    normalize(
        "this that the and for with have from your just about here there what when where like "
        "are was has how you they more today some out our really good great love new first "
        "post friends sharing share video photo openbook https http www com "
        "আমি আমার আমাদের তুমি তোমার আছে এই এবং থেকে জন্য অনেক খুব ভালো নিয়ে আজ সবাই একটি কিছু সাথে"
    ).split()
)


@dataclass(frozen=True)
class Features:
    topics: frozenset[str]
    words: frozenset[str]
    photo: bool


def features(text, photo):
    # Keep combining marks in Bengali words. A repeated tag only counts once.
    tokens = "".join(
        ch
        if ch.isalnum() or ch in "#_" or unicodedata.category(ch).startswith("M")
        else " "
        for ch in normalize(text)
    ).split()
    words = {}
    topics = set()
    for token in tokens:
        word = token.lstrip("#")
        if word in LEXICON:
            topics.add(LEXICON[word])
        if (
            (3 <= len(word) <= 40 or token.startswith("#") and 1 <= len(word) <= 40)
            and word not in STOP
            and not word.isdecimal()
        ):
            words[word] = None
        if len(words) >= 48:
            break
    return Features(frozenset(topics), frozenset(words), photo)


@dataclass
class Interests:
    chosen: set[str] = field(default_factory=set)
    authors: Counter = field(default_factory=Counter)
    topics: Counter = field(default_factory=Counter)
    words: Counter = field(default_factory=Counter)
    formats: Counter = field(default_factory=Counter)
    engaged: set[UUID] = field(default_factory=set)

    def learn(self, post, content, weight):
        self.engaged.add(post.id)
        self.authors[post.author] += weight
        self.formats[content.photo] += weight
        for topic in content.topics:
            self.topics[topic] += weight / math.sqrt(len(content.topics))
        for word in content.words:
            self.words[word] += weight / math.sqrt(len(content.words))


@dataclass
class Candidate:
    post: object
    content: Features
    score: float
    reason: str
    familiar: bool


def score(post, content, profile, public, age_hours, relation, popularity, choice, own):
    # Cap each feature family independently so repeated actions cannot dominate.
    topics = content.topics
    explicit = bool(topics & profile.chosen)
    topic = sum(profile.topics[t] for t in topics) / math.sqrt(max(len(topics), 1))
    words = sum(profile.words[w] for w in content.words) / math.sqrt(
        max(len(content.words), 1)
    )
    topical = (4.0 if public else 3.0) * math.tanh(topic / 5)
    lexical = 3.0 * math.tanh(words / 2)
    # The source post always matches its own vocabulary. Reward discovery of
    # related posts instead of resurfacing the exact item that taught us.
    if post.id in profile.engaged:
        lexical = min(0.0, lexical)
    affinity = (1.4 if public else 3.6) * math.tanh(profile.authors[post.author] / 5)
    format_fit = 0.8 * math.tanh(
        (profile.formats[content.photo] - profile.formats[not content.photo]) / 9
    )
    freshness = 4.0 * 2 ** (-age_hours / (36 if public else 20))
    social = (0.45 if public else 1.25) if relation else 0
    engagement = min(1.8, 0.55 * math.log1p(popularity))
    bonus = (5 if public else 3.5) if explicit else 0
    value = (
        topical
        + lexical
        + affinity
        + format_fit
        + freshness
        + social
        + engagement
        + bonus
    )
    value -= math.log1p(age_hours / 72)
    if post.id in profile.engaged:
        value -= 1.6
    reasons = {
        "recent": freshness * 0.25,
        "popular": engagement,
        "author": affinity,
        "interest": topical + lexical,
        "format": format_fit,
        "network": social,
        "chosen": bonus,
    }
    reason = max(reasons, key=reasons.get)
    if own:
        # Show fresh posts immediately after publishing on Home.
        value = (
            freshness
            - math.log1p(age_hours / 72)
            + (18 if not public and age_hours < 0.5 else 0)
        )
        reason = "own"
    elif choice == "less":
        value -= 40
        reason = "less"
    elif choice == "more":
        value += 3
        reason = "more"
    return Candidate(
        post,
        content,
        value,
        reason,
        explicit or topical + lexical + affinity > 0.75 or own,
    )


def diversify(candidates, public):
    """Greedy re-ranking with a short repetition penalty and fresh exploration."""
    pool = list(candidates)
    result = []
    while pool:
        recent = result[-4:]

        def utility(entry, recent=recent):
            penalty = 0
            for distance, previous in enumerate(reversed(recent), 1):
                if previous.post.author == entry.post.author:
                    penalty += (3.5 if public else 2.2) / distance
                if previous.content.topics & entry.content.topics:
                    penalty += 1.1 / distance
                if (previous.post.original or previous.post.id) == (
                    entry.post.original or entry.post.id
                ):
                    penalty += 6 / distance
                elif (
                    len(entry.content.words) >= 3
                    and entry.content.words == previous.content.words
                ):
                    penalty += 4 / distance
            return entry.score - penalty

        choices = pool
        if public and len(result) % 10 == 6:
            fresh = [
                entry for entry in pool if not entry.familiar and entry.score >= 1.5
            ]
            if fresh:
                choices = fresh
        pick = max(choices, key=utility)
        result.append(pick)
        pool.remove(pick)
    return result
