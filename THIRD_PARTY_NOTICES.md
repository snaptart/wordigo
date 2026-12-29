# Third-party data and notices

de·find·able is built on data made by other people. This file says what each piece is, where it came from, the terms it is used under, and the notice those terms ask for. The About page in the app carries the short form.

The licence check behind this file was done in December 2026 by reading the sources linked below. Where a source could not be read, it says so. It is a record of what was found, not legal advice.

## WordNet

**What it is here:** every word, definition, example sentence and link between meanings (the `words`, `senses`, `synsets`, `samples`, `semlinks` and `lexlinks` tables), and so every question in the game.

**Source:** Princeton University, WordNet 3.1 (the database is a SQL build of it).

**Terms:** the WordNet licence allows use, copying, modification and distribution "for any purpose and without fee or royalty", provided the copyright notice and disclaimer below appear on all copies. The name of Princeton University may not be used in advertising or publicity about distribution. The text below is the WordNet 3.0 licence as held by SPDX (https://spdx.org/licenses/WordNet.html). Princeton's own licence page (https://wordnet.princeton.edu/license-and-commercial-use) refused automated reading, so the 3.1 wording was not compared against it.

**Notice:**

> WordNet Release 3.0
>
> This software and database is being provided to you, the LICENSEE, by Princeton University under the following license. By obtaining, using and/or copying this software and database, you agree that you have read, understood, and will comply with these terms and conditions.:
>
> Permission to use, copy, modify and distribute this software and database and its documentation for any purpose and without fee or royalty is hereby granted, provided that you agree to comply with the following copyright notice and statements, including the disclaimer, and that the same appear on ALL copies of the software, database and documentation, including modifications that you make for internal use or for distribution.
>
> WordNet 3.0 Copyright 2006 by Princeton University. All rights reserved.
>
> THIS SOFTWARE AND DATABASE IS PROVIDED "AS IS" AND PRINCETON UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR IMPLIED. BY WAY OF EXAMPLE, BUT NOT LIMITATION, PRINCETON UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANT- ABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE OF THE LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL NOT INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR OTHER RIGHTS.
>
> The name of Princeton University or Princeton may not be used in advertising or publicity pertaining to distribution of the software and/or database. Title to copyright in this software, database and any associated documentation shall at all times remain with Princeton University and LICENSEE agrees to preserve same.

**Citation:** Princeton University. "About WordNet." WordNet. Princeton University. 2010.

## The CMU Pronouncing Dictionary (CMUdict)

**What it is here:** syllable counts and syllable breaks (the `wordigo_cmudict_syllables` table, loaded from `cmudict-syllabified.txt`), and, through the two projects below, the phonetic transcriptions.

**Source:** Carnegie Mellon University, http://www.speech.cs.cmu.edu/cgi-bin/cmudict ; maintained at https://github.com/cmusphinx/cmudict

**Terms:** a BSD-style licence: redistribution and use, with or without modification, are permitted provided the copyright notice, the list of conditions and the disclaimer are kept. The copy in this repository is release 0.6, whose own header says: "Use of this dictionary, for any research or commercial purpose, is completely unrestricted. If you make use of or redistribute this material, we would appreciate acknowlegement of its origin."

**Notice** (from https://raw.githubusercontent.com/cmusphinx/cmudict/master/LICENSE):

> Copyright (C) 1993-2015 Carnegie Mellon University. All rights reserved.
>
> Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:
>
> 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. The contents of this file are deemed to be source code.
>
> 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
>
> This work was supported in part by funding from the Defense Advanced Research Projects Agency, the Office of Naval Research and the National Science Foundation of the United States of America, and by member companies of the Carnegie Mellon Sphinx Speech Consortium. We acknowledge the contributions of many volunteers to the expansion and improvement of this dictionary.
>
> THIS SOFTWARE IS PROVIDED BY CARNEGIE MELLON UNIVERSITY "AS IS" AND ANY EXPRESSED OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL CARNEGIE MELLON UNIVERSITY NOR ITS EMPLOYEES BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

**Not confirmed:** `cmudict-syllabified.txt` is the syllabified version of CMUdict that `CMUDICT_SYLLABLES.md` credits to the University of Alberta (Kondrak's group). That page (https://webdocs.cs.ualberta.ca/~kondrak/cmudict.html) now redirects to a page that does not exist, so who to credit for the syllable marking, and under what terms it was published, could not be checked. The file itself carries only CMU's notice. This is the one open question in the licence check.

## The phonetic transcriptions (`en_US.txt`)

**What it is here:** the IPA shown beside words (the `wordigo_pronunciations` table, loaded from `en_US.txt`).

**Source:** the ipa-dict project, https://github.com/open-dict-data/ipa-dict , file `data/en_US.txt`. Its README credits the US English data to "a modified version of cmudict-ipa by @lingz, with addition of stress markers made possible by syllabify by @kylebgorman".

**Terms:** MIT throughout, which allows commercial use and asks that the copyright and permission notice be kept:

- ipa-dict: "The MIT License (MIT)", Copyright (c) 2016 dohliam. Its README adds that "third-party datasets retain their original licenses".
- cmudict-ipa (https://github.com/lingz/cmudict-ipa): "The MIT License (MIT)", Copyright (c) 2016 Lingliang Zhang. Its README describes it as "CMUDict encoded in IPA".
- syllabify (https://github.com/kylebgorman/syllabify): the MIT permission text in `syllabify.py`, Copyright (c) 2012-2013 Kyle Gorman.

Since the data is CMUdict re-encoded, CMUdict's notice above applies to it as well.

**A correction:** `PRONUNCIATION_FEATURE.md` in this repository gives ipa-dict's licence as CC BY-SA 4.0. The project's own licence file and README say MIT. That document was not changed.

**Notice** (the MIT text, which is the same for all three):

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Hyphenation patterns

**What it is here:** where a word is broken into syllables for display when CMUdict does not have it (the `hyphen` package from npm, with its US English patterns).

**Not checked:** the licence of the package and of the patterns it ships was not part of this check.

## Typefaces

**What they are here:** the two typefaces the app is set in, served from the app itself (`wordigo-web/src/assets/fonts`) rather than fetched from Google Fonts. The files are the Latin WOFF2 files published by the Fontsource project (`@fontsource/averia-serif-libre` 6.0.0 and `@fontsource-variable/inter` 6.0.1, both marked `OFL-1.1`), used as published.

- **Averia Serif Libre.** "Copyright (c) 2011, Dan Sayers (i@iotic.com), with Reserved Font Name 'Averia' and 'Averia Libre'."
- **Inter.** "Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter)".

**Licence:** both are under the SIL Open Font License, Version 1.1 (https://scripts.sil.org/OFL), which allows the fonts to be bundled and redistributed with software provided the copyright notice and the licence go with them. The full licence text for each is kept beside the files: `OFL-Averia-Serif-Libre.txt` and `OFL-Inter.txt`.

**Not checked:** whether a subset WOFF2 file counts as a "Modified Version" under the licence's Reserved Font Name clause. The files are the ones Fontsource distributes under these names and have not been altered here.

## Word lists for packs

No outside word list is shipped. The pack mechanism (`wordigo-backend/src/packs`) is in place and `LIST_PACKS` is empty.

Two lists were found whose licence allows commercial use, neither of which has been added:

- **New General Service List** and **New Academic Word List** (Browne, Culligan and Phillips), https://www.newgeneralservicelist.com . Both are "licensed under a Creative Commons Attribution-ShareAlike 4.0 International License", and the site says they are free to use "including commercially". Attribution is required, and share-alike applies to adaptations of the lists; whether a pack built from one counts as an adaptation was not settled.

The terms of Averil Coxhead's Academic Word List could not be read (its page at Victoria University of Wellington refused automated reading), so it should be treated as not cleared.
