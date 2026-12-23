"""music API views, /api/music/"""

from common.serializers import ErrorResponseSerializer
from common.views_base import AdminOnly, ApiBaseView
from drf_spectacular.utils import OpenApiResponse, extend_schema
from music.models import MusicAlbum
from music.serializers import (
    MusicActionSerializer,
    MusicAddSerializer,
    MusicAlbumDetailSerializer,
    MusicAlbumSerializer,
    MusicArtistDetailSerializer,
    MusicArtistQuerySerializer,
    MusicArtistSerializer,
    MusicChangeSerializer,
    MusicGenresQuerySerializer,
    MusicLibrariesSerializer,
    MusicListQuerySerializer,
    MusicListSerializer,
    MusicPreviewSerializer,
    MusicSetupSerializer,
    MusicTestSerializer,
    MusicUrlSerializer,
)
from music.src import present
from music.src.catalog import artist_releases, find_artists
from music.src.handoff import poll
from music.src.lookup import add, preview
from music.src.metadata import answer, can_answer, set_edits
from music.src.settings import load
from rest_framework import serializers
from rest_framework.response import Response

BAD_REQUEST = OpenApiResponse(
    ErrorResponseSerializer(), description="bad request"
)
NOT_FOUND = OpenApiResponse(ErrorResponseSerializer(), description="not found")
PAGE_SIZE = 30


def _error(message: str, status: int = 400) -> Response:
    return Response({"error": message}, status=status)


class MusicListView(ApiBaseView):
    """resolves to /api/music/
    GET: what was downloaded from YouTube Music
    POST: download an album, a playlist or a song
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        parameters=[MusicListQuerySerializer()],
        responses=MusicListSerializer(),
    )
    def get(self, request):
        """list and search the record"""
        query = MusicListQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        data = query.validated_data
        albums = present.find(data["q"], data["open"])
        page = max(data.get("page", 1), 1)
        start = (page - 1) * PAGE_SIZE
        return Response(
            {
                "data": present.albums_dicts(
                    list(albums[start : start + PAGE_SIZE])
                ),
                "paginate": {
                    "page": page,
                    "page_size": PAGE_SIZE,
                    "total": albums.count(),
                },
            }
        )

    @extend_schema(
        request=MusicAddSerializer(),
        responses={201: MusicAlbumSerializer(), 400: BAD_REQUEST},
    )
    def post(self, request):
        """download the audio and hand it over to utunes"""
        serializer = MusicAddSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        config = load()
        if not config.ready:
            return _error(f"not set up: {', '.join(config.missing)}")
        try:
            album = add(**serializer.validated_data)
        except ValueError as err:
            return _error(str(err))
        return Response(present.albums_dicts([album])[0], status=201)


class MusicPreviewView(ApiBaseView):
    """resolves to /api/music/preview/
    POST: what a link is and what of it you have already
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        request=MusicUrlSerializer(),
        responses={200: MusicPreviewSerializer(), 400: BAD_REQUEST},
    )
    def post(self, request):
        """read a link from YouTube, stores nothing"""
        serializer = MusicUrlSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            return Response(preview(serializer.validated_data["url"]))
        except ValueError as err:
            return _error(str(err))


class MusicArtistsView(ApiBaseView):
    """resolves to /api/music/artists/
    GET: artists on YouTube Music with that name
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        parameters=[MusicArtistQuerySerializer()],
        responses={200: MusicArtistSerializer(many=True), 400: BAD_REQUEST},
    )
    def get(self, request):
        """search YouTube Music, stores nothing"""
        query = MusicArtistQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        try:
            return Response(find_artists(query.validated_data["q"]))
        except ValueError as err:
            return _error(str(err))


class MusicArtistView(ApiBaseView):
    """resolves to /api/music/artists/<artist_id>/
    GET: the albums, EPs and singles of an artist
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        responses={200: MusicArtistDetailSerializer(), 400: BAD_REQUEST}
    )
    def get(self, request, artist_id):
        """all releases, and which of them are in the record"""
        # pylint: disable=unused-argument
        try:
            return Response(artist_releases(artist_id))
        except ValueError as err:
            return _error(str(err))


class MusicEditsView(ApiBaseView):
    """resolves to /api/music/<album_id>/edits/
    PUT: change the metadata of an album that utunes doesn't have yet, or
    answer what utunes asked about finished metadata
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        request=MusicChangeSerializer(),
        responses={
            200: MusicAlbumDetailSerializer(),
            400: BAD_REQUEST,
            404: NOT_FOUND,
        },
    )
    def put(self, request, album_id):
        """replaces all changes; what is left out is as YouTube has it"""
        serializer = MusicChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        edits = dict(serializer.validated_data)
        finished = edits.pop("finished", False)
        try:
            album = MusicAlbum.objects.get(pk=album_id)
            change = answer if finished and can_answer(album) else set_edits
            album = change(album_id, edits, finished)
        except MusicAlbum.DoesNotExist:
            return _error("not in the record", 404)
        except ValueError as err:
            return _error(str(err))
        return Response(present.album_dict(album))


class MusicAlbumView(ApiBaseView):
    """resolves to /api/music/<album_id>/
    GET: one album with its songs
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        responses={200: MusicAlbumDetailSerializer(), 404: NOT_FOUND}
    )
    def get(self, request, album_id):
        """album with songs"""
        # pylint: disable=unused-argument
        album = MusicAlbum.objects.filter(pk=album_id).first()
        if not album:
            return _error("not in the record", 404)
        return Response(present.album_dict(album))


class MusicActionView(ApiBaseView):
    """resolves to /api/music/<album_id>/actions/
    POST: retry, send or remove
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        request=MusicActionSerializer(),
        responses={
            200: MusicAlbumSerializer(),
            400: BAD_REQUEST,
            404: NOT_FOUND,
        },
    )
    def post(self, request, album_id):
        """act on an album"""
        serializer = MusicActionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            album = present.apply_action(
                album_id, serializer.validated_data["action"]
            )
        except MusicAlbum.DoesNotExist:
            return _error("not in the record", 404)
        except ValueError as err:
            return _error(str(err))
        return Response(present.albums_dicts([album])[0])


class MusicLibrariesView(ApiBaseView):
    """resolves to /api/music/libraries/
    GET: where finished metadata can go, always 200
    """

    permission_classes = [AdminOnly]

    @extend_schema(responses=MusicLibrariesSerializer())
    def get(self, request):
        """whether TA may send finished metadata, and the libraries"""
        # pylint: disable=unused-argument
        return Response(present.libraries())


class MusicGenresView(ApiBaseView):
    """resolves to /api/music/genres/
    GET: names of the genres of a library
    """

    permission_classes = [AdminOnly]

    @extend_schema(
        parameters=[MusicGenresQuerySerializer()],
        responses={
            200: serializers.ListSerializer(child=serializers.CharField()),
            400: BAD_REQUEST,
        },
    )
    def get(self, request):
        """genres that utunes has in a library"""
        query = MusicGenresQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        try:
            return Response(present.genres(query.validated_data["library_id"]))
        except ValueError as err:
            return _error(str(err))


class MusicCheckView(ApiBaseView):
    """resolves to /api/music/check/
    POST: ask utunes now, instead of at the next poll
    """

    permission_classes = [AdminOnly]

    @extend_schema(request=None, responses={204: None})
    def post(self, request):
        """ask utunes how far the music is"""
        # pylint: disable=unused-argument
        poll()
        return Response(status=204)


class MusicSetupView(ApiBaseView):
    """resolves to /api/music/setup/
    GET: what is set up
    POST: test the connection to utunes, always 200
    """

    permission_classes = [AdminOnly]

    @extend_schema(responses=MusicSetupSerializer())
    def get(self, request):
        """what is set up, never the token"""
        # pylint: disable=unused-argument
        return Response(present.setup())

    @extend_schema(request=None, responses=MusicTestSerializer())
    def post(self, request):
        """test the connection"""
        # pylint: disable=unused-argument
        return Response(present.test())
