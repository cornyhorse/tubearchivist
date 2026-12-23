"""celery entry point of the handoff to utunes"""

from celery import shared_task

from music.src.handoff import poll


@shared_task(name="music_poll")
def music_poll() -> int:
    """every two minutes from beat: how far is the music in utunes"""
    return poll()
