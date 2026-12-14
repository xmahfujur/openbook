BEGIN;

CREATE TABLE alembic_version (
    version_num VARCHAR(32) NOT NULL,
    CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);

-- Running upgrade  -> 970d1458690d

CREATE TABLE outbox_events (
    id UUID NOT NULL,
    kind VARCHAR(64) NOT NULL,
    payload JSONB NOT NULL,
    processed BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id)
);

CREATE TABLE users (
    id UUID NOT NULL,
    username VARCHAR(30) NOT NULL,
    status VARCHAR(32) NOT NULL,
    role VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    CHECK (role IN ('member','admin')),
    CHECK (status IN ('pending','active','suspended','deactivated')),
    CHECK (username ~ '^[a-z0-9_]{3,30}$'),
    UNIQUE (username)
);

CREATE TABLE audit_logs (
    id UUID NOT NULL,
    actor UUID,
    event VARCHAR(64) NOT NULL,
    fingerprint VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(actor) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_attempt ON audit_logs (fingerprint, event, created_at);

CREATE TABLE auth_identities (
    user_id UUID NOT NULL,
    email VARCHAR(254) NOT NULL,
    verified BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id),
    CHECK (email = lower(email)),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE (email)
);

CREATE TABLE email_verification_tokens (
    email VARCHAR(254) NOT NULL,
    id UUID NOT NULL,
    digest VARCHAR(64) NOT NULL,
    user_id UUID NOT NULL,
    expires TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE (digest),
    UNIQUE (user_id)
);

CREATE INDEX ix_email_verification_tokens_expires ON email_verification_tokens (expires);

CREATE TABLE friend_requests (
    source UUID NOT NULL,
    target UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (source, target),
    CHECK (source <> target),
    FOREIGN KEY(source) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(target) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_friend_requests_target ON friend_requests (target);

CREATE UNIQUE INDEX ix_pending_pair ON friend_requests (least(source, target), greatest(source, target));

CREATE TABLE friendships (
    source UUID NOT NULL,
    target UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (source, target),
    CHECK (source < target),
    FOREIGN KEY(source) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(target) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_friendships_target ON friendships (target);

CREATE TABLE media_assets (
    id UUID NOT NULL,
    owner UUID NOT NULL,
    object_key VARCHAR(120) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(owner) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE (object_key)
);

CREATE INDEX ix_media_assets_owner ON media_assets (owner);

CREATE TABLE password_reset_tokens (
    id UUID NOT NULL,
    digest VARCHAR(64) NOT NULL,
    user_id UUID NOT NULL,
    expires TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE (digest),
    UNIQUE (user_id)
);

CREATE INDEX ix_password_reset_tokens_expires ON password_reset_tokens (expires);

CREATE TABLE posts (
    id UUID NOT NULL,
    author UUID NOT NULL,
    body VARCHAR(5000) NOT NULL,
    audience VARCHAR(32) NOT NULL,
    original UUID,
    deleted_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    CHECK (audience IN ('public','friends','private')),
    CHECK (original IS NULL OR original <> id),
    FOREIGN KEY(author) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(original) REFERENCES posts (id) ON DELETE CASCADE
);

CREATE INDEX ix_author_posts ON posts (author, created_at, id);

CREATE INDEX ix_posts_original ON posts (original);

CREATE INDEX ix_timeline ON posts (created_at, id);

CREATE TABLE user_blocks (
    source UUID NOT NULL,
    target UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (source, target),
    CHECK (source <> target),
    FOREIGN KEY(source) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(target) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_user_blocks_target ON user_blocks (target);

CREATE TABLE user_credentials (
    user_id UUID NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE user_follows (
    source UUID NOT NULL,
    target UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (source, target),
    CHECK (source <> target),
    FOREIGN KEY(source) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(target) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_user_follows_target ON user_follows (target);

CREATE TABLE user_notification_preferences (
    user_id UUID NOT NULL,
    in_app BOOLEAN NOT NULL,
    email BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE user_privacy_settings (
    user_id UUID NOT NULL,
    audience VARCHAR(32) NOT NULL,
    requests VARCHAR(32) NOT NULL,
    friends VARCHAR(32) NOT NULL,
    discoverable BOOLEAN NOT NULL,
    visibility VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id),
    CHECK (audience IN ('public','friends','private')),
    CHECK (friends IN ('public','friends','private')),
    CHECK (requests IN ('public','private')),
    CHECK (visibility IN ('public','friends','private')),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE user_sessions (
    device VARCHAR(180) NOT NULL,
    id UUID NOT NULL,
    digest VARCHAR(64) NOT NULL,
    user_id UUID NOT NULL,
    expires TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE (digest)
);

CREATE INDEX ix_user_sessions_expires ON user_sessions (expires);

CREATE INDEX ix_user_sessions_user_id ON user_sessions (user_id);

CREATE TABLE comments (
    id UUID NOT NULL,
    author UUID NOT NULL,
    post_id UUID NOT NULL,
    parent UUID,
    body VARCHAR(1500) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    CHECK (length(trim(body))>0),
    FOREIGN KEY(author) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(parent) REFERENCES comments (id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE
);

CREATE INDEX ix_comments_parent ON comments (parent);

CREATE INDEX ix_discussion ON comments (post_id, created_at);

CREATE TABLE moderation_actions (
    id UUID NOT NULL,
    admin UUID,
    subject UUID,
    action VARCHAR(40) NOT NULL,
    post_id UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(admin) REFERENCES users (id) ON DELETE SET NULL,
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE SET NULL,
    FOREIGN KEY(subject) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE notifications (
    id UUID NOT NULL,
    user_id UUID NOT NULL,
    actor UUID NOT NULL,
    kind VARCHAR(32) NOT NULL,
    post_id UUID,
    read BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(actor) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_inbox ON notifications (user_id, created_at);

CREATE TABLE post_media (
    post_id UUID NOT NULL,
    asset_id UUID NOT NULL,
    position VARCHAR(1) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (post_id, asset_id),
    FOREIGN KEY(asset_id) REFERENCES media_assets (id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE,
    UNIQUE (asset_id),
    UNIQUE (post_id, position)
);

CREATE TABLE reactions (
    post_id UUID NOT NULL,
    user_id UUID NOT NULL,
    kind VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (post_id, user_id),
    CHECK (kind IN ('like','love','laugh','wow','sad')),
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE reports (
    id UUID NOT NULL,
    reporter UUID NOT NULL,
    subject UUID NOT NULL,
    post_id UUID,
    reason VARCHAR(500) NOT NULL,
    resolved BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE,
    FOREIGN KEY(reporter) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY(subject) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE saved_posts (
    user_id UUID NOT NULL,
    post_id UUID NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY(post_id) REFERENCES posts (id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE user_profiles (
    user_id UUID NOT NULL,
    first_name VARCHAR(50) NOT NULL,
    last_name VARCHAR(50) NOT NULL,
    birthday DATE NOT NULL,
    gender VARCHAR(40),
    mobile VARCHAR(16),
    bio VARCHAR(300),
    location VARCHAR(100),
    website VARCHAR(500),
    avatar UUID,
    cover UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id),
    FOREIGN KEY(avatar) REFERENCES media_assets (id) ON DELETE SET NULL,
    FOREIGN KEY(cover) REFERENCES media_assets (id) ON DELETE SET NULL,
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

INSERT INTO alembic_version (version_num) VALUES ('970d1458690d') RETURNING alembic_version.version_num;

COMMIT;
