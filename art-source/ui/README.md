# Touch button art

`drift-button-source.jpg` and `boost-button-source.jpg` are the originals of the DRIFT and BOOST touch buttons.

The JPEGs here are the 1232 px previews of those. `python3 art-source/ui/cut-buttons.py` (needs Pillow) cuts each button out on its own circle and writes the 288 px WebP the game loads. The circles were measured from the previews: DRIFT centre 608, 620, radius 574; BOOST centre 608, 624, radius 577.