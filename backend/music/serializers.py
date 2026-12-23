"""music API serializers"""

# pylint: disable=abstract-method

from jobs.serializers import JobSerializer
from music.models import ApprovalState, TrackStatus
from music.src.catalog import TYPES
from music.src.present import ACTIONS, STATES
from rest_framework import serializers

KINDS = ["album", "playlist", "song"]


class MusicUrlSerializer(serializers.Serializer):
    """a link to an album, a playlist or a song"""

    url = serializers.CharField(max_length=500)


class NoOtherFields(serializers.Serializer):
    """a field that doesn't exist is a mistake, not nothing"""

    # pylint: disable=abstract-method

    def to_internal_value(self, data):
        """say which one it is"""
        if isinstance(data, dict):
            if other := sorted(data.keys() - self.fields.keys()):
                raise serializers.ValidationError(
                    {str(key): ["there is no such field"] for key in other}
                )
        return super().to_internal_value(data)


class MusicAlbumTagsSerializer(NoOtherFields):
    """metadata of an album or a song; empty: as YouTube has it"""

    album = serializers.CharField(
        required=False, allow_blank=True, max_length=300
    )
    album_artist = serializers.CharField(
        required=False, allow_blank=True, max_length=300
    )
    year = serializers.IntegerField(
        required=False, allow_null=True, min_value=1000, max_value=2999
    )
    genre = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=1000,
        help_text="several with a semicolon",
    )


class MusicTrackTagsSerializer(MusicAlbumTagsSerializer):
    """metadata of a song; counts before that of the album"""

    title = serializers.CharField(
        required=False, allow_blank=True, max_length=300
    )
    artists = serializers.ListField(
        child=serializers.CharField(max_length=300),
        required=False,
        max_length=30,
    )
    track = serializers.IntegerField(
        required=False, allow_null=True, min_value=1, max_value=999
    )
    disc = serializers.IntegerField(
        required=False, allow_null=True, min_value=1, max_value=99
    )


class MusicTrackEditSerializer(MusicTrackTagsSerializer):
    """what a person changed of a song"""

    youtube_id = serializers.CharField(max_length=16)


class MusicEditsSerializer(NoOtherFields):
    """what a person changed of an album and its songs"""

    album = MusicAlbumTagsSerializer(required=False)
    tracks = MusicTrackEditSerializer(many=True, required=False)


class MusicFinishedSerializer(NoOtherFields):
    """
    the metadata is finished: utunes approves it without its Pending page
    """

    library_id = serializers.RegexField(
        r"^[A-Za-z0-9-]{1,64}$", help_text="where a person will land it"
    )
    library = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        max_length=300,
        help_text="its name, for people",
    )
    folder = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        max_length=1500,
        help_text="only for a library with several, see folders of the album",
    )
    no_genre = serializers.BooleanField(
        required=False, default=False, help_text="there is none, on purpose"
    )
    placeholders_ok = serializers.BooleanField(
        required=False,
        default=False,
        help_text='names like "Track 1" are right',
    )


class MusicChangeSerializer(MusicEditsSerializer):
    """PUT /api/music/<id>/edits/"""

    finished = MusicFinishedSerializer(
        required=False,
        allow_null=True,
        help_text="null: a person approves it in utunes; left out: no change",
    )


class MusicAddSerializer(MusicUrlSerializer):
    """POST /api/music/"""

    edits = MusicEditsSerializer(
        required=False,
        help_text="metadata to use instead of YouTube's",
    )

    finished = MusicFinishedSerializer(
        required=False,
        allow_null=True,
        default=None,
        help_text="null: a person approves it in utunes",
    )

    again = serializers.BooleanField(
        required=False,
        default=False,
        help_text="also the songs that you have already",
    )

    songs = serializers.ListField(
        child=serializers.CharField(),
        required=False,
        allow_empty=False,
        max_length=1000,
        help_text="exactly these youtube ids of the preview, instead of again",
    )


class MusicListQuerySerializer(serializers.Serializer):
    """GET /api/music/"""

    q = serializers.CharField(
        required=False,
        allow_blank=True,
        default="",
        help_text="words of an album, an artist or a song, or an id",
    )
    open = serializers.BooleanField(
        required=False, default=False, help_text="only what isn't finished"
    )
    page = serializers.IntegerField(required=False)


class MusicArtistQuerySerializer(serializers.Serializer):
    """GET /api/music/artists/"""

    q = serializers.CharField(max_length=200, help_text="name of an artist")


class MusicArtistSerializer(serializers.Serializer):
    """an artist on YouTube Music"""

    id = serializers.CharField()
    name = serializers.CharField()
    image_url = serializers.CharField(allow_blank=True)


class MusicReleaseSerializer(serializers.Serializer):
    """an album, an EP or a single of an artist"""

    source_id = serializers.CharField(help_text="takes the place of a link")
    title = serializers.CharField()
    type = serializers.ChoiceField(choices=TYPES)
    year = serializers.IntegerField(allow_null=True)
    cover_url = serializers.CharField(allow_blank=True)
    album_id = serializers.IntegerField(
        allow_null=True, help_text="in the record"
    )
    state = serializers.ChoiceField(choices=STATES, allow_null=True)
    in_library = serializers.BooleanField(
        help_text="wherever it came from, as far as utunes knows"
    )
    library_songs = serializers.IntegerField(
        help_text="songs that the library has of it"
    )


class MusicArtistDetailSerializer(MusicArtistSerializer):
    """an artist with all releases"""

    releases = MusicReleaseSerializer(many=True)
    library_error = serializers.CharField(
        allow_blank=True, help_text="why the library couldn't be asked"
    )


class MusicPreviewTrackSerializer(serializers.Serializer):
    """a song of a link"""

    youtube_id = serializers.CharField()
    position = serializers.IntegerField()
    title = serializers.CharField()
    artist = serializers.CharField(allow_blank=True)
    duration_seconds = serializers.IntegerField(allow_null=True)
    downloaded_at = serializers.DateTimeField(allow_null=True)
    landed_at = serializers.DateTimeField(allow_null=True)
    in_library = serializers.BooleanField(
        help_text="wherever it came from, as far as utunes knows"
    )


class MusicLibraryAlbumSerializer(serializers.Serializer):
    """an album of the music library"""

    title = serializers.CharField()
    artist = serializers.CharField(allow_blank=True)
    year = serializers.IntegerField(allow_null=True)
    library = serializers.CharField(allow_blank=True)


class MusicPreviewSerializer(serializers.Serializer):
    """POST /api/music/preview/ response"""

    source_id = serializers.CharField()
    kind = serializers.ChoiceField(choices=KINDS)
    title = serializers.CharField()
    artist = serializers.CharField(allow_blank=True)
    cover_url = serializers.CharField(allow_blank=True)
    tracks = MusicPreviewTrackSerializer(many=True)
    year = serializers.IntegerField(
        allow_null=True, help_text="known when it was downloaded before"
    )
    edits = MusicEditsSerializer(help_text="changed the last time")
    library_albums = MusicLibraryAlbumSerializer(
        many=True, help_text="where the library has it, or songs of it"
    )
    library_error = serializers.CharField(
        allow_blank=True, help_text="why the library couldn't be asked"
    )
    new_count = serializers.IntegerField(
        help_text="songs that were never downloaded and aren't in the library"
    )
    album_id = serializers.IntegerField(allow_null=True)
    in_progress = serializers.BooleanField()


class MusicAlbumSerializer(serializers.Serializer):
    """an album, a playlist or a song, and how far it is"""

    id = serializers.IntegerField()
    source_id = serializers.CharField()
    kind = serializers.ChoiceField(choices=KINDS)
    title = serializers.CharField()
    artist = serializers.CharField(allow_blank=True)
    year = serializers.IntegerField(allow_null=True)
    cover_url = serializers.CharField(allow_blank=True)
    state = serializers.ChoiceField(choices=STATES)
    message = serializers.CharField(allow_blank=True)
    edits = MusicAlbumTagsSerializer()
    editable = serializers.BooleanField(
        help_text="TA has the songs: the metadata can be changed here"
    )
    finished = MusicFinishedSerializer(allow_null=True)
    approval = serializers.ChoiceField(
        choices=ApprovalState.choices,
        allow_blank=True,
        help_text="what became of the finished metadata in utunes",
    )
    approval_note = serializers.CharField(allow_blank=True)
    can_answer = serializers.BooleanField(
        help_text="utunes asked for metadata: it can be sent again, finished"
    )
    actions = serializers.ListField(
        child=serializers.ChoiceField(choices=ACTIONS)
    )
    track_count = serializers.IntegerField()
    downloaded_count = serializers.IntegerField()
    landed_count = serializers.IntegerField()
    utunes_url = serializers.CharField(allow_null=True)
    job = JobSerializer(allow_null=True)
    created_at = serializers.DateTimeField()
    landed_at = serializers.DateTimeField(allow_null=True)


class MusicTrackSerializer(serializers.Serializer):
    """a song in the record"""

    youtube_id = serializers.CharField()
    position = serializers.IntegerField()
    title = serializers.CharField()
    artist = serializers.CharField(allow_blank=True)
    duration_seconds = serializers.IntegerField(allow_null=True)
    status = serializers.ChoiceField(choices=TrackStatus.choices)
    message = serializers.CharField(allow_blank=True)
    downloaded_at = serializers.DateTimeField(allow_null=True)
    landed_at = serializers.DateTimeField(allow_null=True)
    landed_as = serializers.CharField(allow_blank=True)
    tags = MusicTrackTagsSerializer(
        help_text="as YouTube has them, empty before the download"
    )
    edits = MusicTrackTagsSerializer()


class MusicProblemSerializer(serializers.Serializer):
    """a value that utunes doesn't approve"""

    youtube_id = serializers.CharField(allow_blank=True)
    field = serializers.CharField(allow_blank=True)
    reason = serializers.CharField()


class MusicAlbumDetailSerializer(MusicAlbumSerializer):
    """an album with its songs"""

    tracks = MusicTrackSerializer(many=True)
    problems = MusicProblemSerializer(
        many=True, help_text="what utunes asked for"
    )
    folders = serializers.ListField(
        child=serializers.CharField(),
        help_text="of the library, when utunes asked for one of them",
    )


class MusicPaginateSerializer(serializers.Serializer):
    """page of the list"""

    page = serializers.IntegerField()
    page_size = serializers.IntegerField()
    total = serializers.IntegerField()


class MusicListSerializer(serializers.Serializer):
    """GET /api/music/ response"""

    data = MusicAlbumSerializer(many=True)
    paginate = MusicPaginateSerializer()


class MusicActionSerializer(serializers.Serializer):
    """POST /api/music/<id>/actions/"""

    action = serializers.ChoiceField(choices=ACTIONS)


class MusicSetupSerializer(serializers.Serializer):
    """GET /api/music/setup/ response"""

    ready = serializers.BooleanField()
    missing = serializers.ListField(
        child=serializers.CharField(),
        help_text="environment variables that aren't set",
    )
    folder = serializers.CharField(allow_blank=True)
    folder_ok = serializers.BooleanField()
    utunes_path = serializers.CharField(allow_blank=True)
    web_url = serializers.CharField(allow_blank=True)


class MusicTestSerializer(serializers.Serializer):
    """POST /api/music/setup/ response, see ok and error"""

    ok = serializers.BooleanField()
    version = serializers.CharField(allow_null=True)
    can_approve = serializers.BooleanField(
        help_text="the token may approve finished metadata"
    )
    error = serializers.CharField(allow_null=True)


class MusicLibrarySerializer(serializers.Serializer):
    """a music library of utunes"""

    id = serializers.CharField()
    name = serializers.CharField()


class MusicLibrariesSerializer(serializers.Serializer):
    """GET /api/music/libraries/ response, always 200"""

    available = serializers.BooleanField(
        help_text="metadata can be sent as finished"
    )
    libraries = MusicLibrarySerializer(many=True)
    error = serializers.CharField(allow_blank=True)


class MusicGenresQuerySerializer(serializers.Serializer):
    """GET /api/music/genres/"""

    library_id = serializers.RegexField(r"^[A-Za-z0-9-]{1,64}$")
