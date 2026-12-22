"""Prompts used for the golden data. Only characters the model knows."""

_PLAY = (
    "ROMEO:\nBut, soft! what light through yonder window breaks?\nIt is the east, and Juliet is the sun.\n"
    "\nJULIET:\nO Romeo, Romeo! wherefore art thou Romeo?\nDeny thy father and refuse thy name;\n"
    "Or, if thou wilt not, be but sworn my love,\nAnd I'll no longer be a Capulet.\n"
    "\nROMEO:\nShall I hear more, or shall I speak at this?\n"
)


def prompts(vocabulary: list[str]) -> list[str]:
    return [
        "T",
        "\n",
        "To",
        "ROMEO:",
        "To be, or not to b",
        "To be, or not to be",
        "To be, or not to be, that is the question",
        "My lord, I ",
        "The king is ",
        "I love you",
        "The cat sat on the ",
        "First Citizen:\nBefore we proceed any further, hear me speak.",
        "aaaaaaaaaaaaaaaa",
        "\n\n\n\n",
        "the the the the the ",
        "!$&',-.3:;?",
        "".join(vocabulary),  # every character the model knows
        _PLAY[:32],
        _PLAY[:128],
        _PLAY[:256],  # the longest input the model accepts
    ]
