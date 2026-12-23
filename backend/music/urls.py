"""music API urls, /api/music/"""

from django.urls import path
from music import views

urlpatterns = [
    path("", views.MusicListView.as_view(), name="api-music"),
    path(
        "preview/", views.MusicPreviewView.as_view(), name="api-music-preview"
    ),
    path(
        "artists/", views.MusicArtistsView.as_view(), name="api-music-artists"
    ),
    path(
        "artists/<str:artist_id>/",
        views.MusicArtistView.as_view(),
        name="api-music-artist",
    ),
    path(
        "<int:album_id>/edits/",
        views.MusicEditsView.as_view(),
        name="api-music-edits",
    ),
    path(
        "libraries/",
        views.MusicLibrariesView.as_view(),
        name="api-music-libraries",
    ),
    path("genres/", views.MusicGenresView.as_view(), name="api-music-genres"),
    path("check/", views.MusicCheckView.as_view(), name="api-music-check"),
    path("setup/", views.MusicSetupView.as_view(), name="api-music-setup"),
    path(
        "<int:album_id>/",
        views.MusicAlbumView.as_view(),
        name="api-music-album",
    ),
    path(
        "<int:album_id>/actions/",
        views.MusicActionView.as_view(),
        name="api-music-action",
    ),
]
