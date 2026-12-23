"""music API serializers"""

# pylint: disable=abstract-method

from rest_framework import serializers

from jobs.serializers import JobSerializer
from music.models import TrackStatus
from music.src.present import ACTIONS, STATES

KINDS = ["album", "playlist", "song"]


class MusicUrlSerializer(serializers.Serializer):
    """a link to an album, a playlist or a song"""

    url = serializers.CharField(max_length=500)


class MusicAddSerializer(MusicUrlSerializer):
    """POST /api/music/"""

    again = serializers.BooleanField(
        required=False,
        default=False,
        help_text="also the songs that were downloaded before",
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


class MusicPreviewTrackSerializer(serializers.Serializer):
    """a song of a link"""

    youtube_id = serializers.CharField()
    position = serializers.IntegerField()
    title = serializers.CharField()
    artist = serializers.CharField(allow_blank=True)
    duration_seconds = serializers.IntegerField(allow_null=True)
    downloaded_at = serializers.DateTimeField(allow_null=True)
    landed_at = serializers.DateTimeField(allow_null=True)


class MusicPreviewSerializer(serializers.Serializer):
    """POST /api/music/preview/ response"""

    source_id = serializers.CharField()
    kind = serializers.ChoiceField(choices=KINDS)
    title = serializers.CharField()
    artist = serializers.CharField(allow_blank=True)
    cover_url = serializers.CharField(allow_blank=True)
    tracks = MusicPreviewTrackSerializer(many=True)
    new_count = serializers.IntegerField(
        help_text="songs that were never downloaded"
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


class MusicAlbumDetailSerializer(MusicAlbumSerializer):
    """an album with its songs"""

    tracks = MusicTrackSerializer(many=True)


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
    error = serializers.CharField(allow_null=True)
